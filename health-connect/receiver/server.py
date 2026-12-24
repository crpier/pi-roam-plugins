"""Single-device, ingestion-only Health Connect v3 receiver. Serve behind private TLS."""

import asyncio
import hmac
import os
from contextlib import asynccontextmanager
from pathlib import Path

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import Response, JSONResponse
from starlette.routing import Route
from snekql.sqlite import Config, Database
from . import contracts as wire
from .ingestion import (
    HealthConnectIngestion,
    HealthConnectCursorConflict,
    HealthConnectRequestIdentityConflict,
)
from .persistence import create_health_connect_schema
from .result import Err

PREFIX = "/api/telemetry/health-connect/"
LIMIT = 16 * 1024 * 1024


async def process(service, op, raw):
    if op == "sync-state":
        query = wire.HealthConnectSyncStateQuery.model_validate(raw)
        return await service.fetch_sync_state(
            query.installation_id, wire.parse_record_types(query.record_types)
        )
    if op == "step-aggregates":
        return await service.ingest_step_aggregate_snapshot(
            wire.HealthConnectStepAggregateSnapshotRequest.model_validate_json(raw)
        )
    schema = {
        "batches": wire.HealthConnectBatchRequest,
        "sync-state/baselines": wire.StartHealthConnectBaselineRequest,
        "sync-state/baselines/complete": wire.CompleteHealthConnectBaselineRequest,
    }[op]
    body = schema.model_validate_json(raw)
    if body.contract_version != 3:
        raise ValueError()
    kinds = wire.canonical_record_types(list(body.record_types))
    wire.validate_versioned_record_types(3, kinds)
    if op == "batches":
        return await service.ingest_batch(body)
    if op == "sync-state/baselines":
        return await service.start_baseline(
            installation_id=body.installation_id,
            record_types=kinds,
            starting_token=body.starting_token,
            request_id=body.request_id,
        )
    result = await service.complete_baseline(body)
    if isinstance(result, Err):
        return result
    # Android immediately polls changes from the token acquired before scanning.
    return await service.fetch_sync_state(body.installation_id, kinds)


def create_app(path: Path, token: str, *, contacts: Path | None = None):
    if (
        len(token) < 32
        or not token.isascii()
        or not token.isprintable()
        or " " in token
    ):
        raise ValueError("invalid receiver credential")
    expected = b"Bearer " + token.encode()
    gate = asyncio.Lock()

    @asynccontextmanager
    async def lifespan(app):
        db = await Database.initialize(backend=Config(database=path))
        try:
            await create_health_connect_schema(db)
            app.state.service = HealthConnectIngestion(db)
            yield
        finally:
            await db.close()

    async def receive(request: Request):
        if not hmac.compare_digest(
            request.headers.get("authorization", "").encode("latin1"), expected
        ):
            return Response(status_code=401)
        if request.method in ("GET", "POST"):
            try:
                ((contacts or path.parent) / "last-contact").touch(mode=0o600)
            except OSError:
                # Never turn a monitoring fault into a failed health upload.
                pass
        op = request.url.path.removeprefix(PREFIX)
        try:
            async with asyncio.timeout(90), gate:
                if op == "sync-state":
                    raw = dict(request.query_params)
                else:
                    if (
                        request.headers.get("content-type", "").split(";")[0]
                        != "application/json"
                    ):
                        return Response(status_code=415)
                    raw = bytearray()
                    async for chunk in request.stream():
                        if len(raw) + len(chunk) > LIMIT:
                            return Response(status_code=413)
                        raw.extend(chunk)
                outcome = await process(request.app.state.service, op, raw)
                if isinstance(outcome, Err):
                    return Response(
                        status_code=409
                        if isinstance(
                            outcome.error,
                            (
                                HealthConnectCursorConflict,
                                HealthConnectRequestIdentityConflict,
                            ),
                        )
                        else 422
                    )
                data = getattr(outcome, "value", outcome)
                return JSONResponse(
                    data.model_dump(mode="json"), headers={"Cache-Control": "no-store"}
                )
        except (ValueError, wire.HealthConnectContractError):
            return Response(status_code=422)
        except Exception:
            return Response(status_code=503)

    return Starlette(
        lifespan=lifespan,
        routes=[
            Route(
                PREFIX + op, receive, methods=["GET" if op == "sync-state" else "POST"]
            )
            for op in (
                "sync-state",
                "sync-state/baselines",
                "sync-state/baselines/complete",
                "batches",
                "step-aggregates",
            )
        ],
    )


if __name__ == "__main__":
    import uvicorn

    os.umask(0o077)
    app = create_app(
        Path(os.environ["HEALTH_DB"]),
        Path(os.environ["HEALTH_TOKEN_FILE"]).read_text().strip(),
        contacts=Path(os.environ["CONTACT_DIR"])
        if "CONTACT_DIR" in os.environ
        else None,
    )
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=8786,
        access_log=False,
        proxy_headers=False,
        log_level="critical",
    )
