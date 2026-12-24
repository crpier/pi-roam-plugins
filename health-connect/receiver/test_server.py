import json
from pathlib import Path
import tempfile
import unittest
import sqlite3
from starlette.testclient import TestClient
from .server import create_app, PREFIX


class Sync(unittest.TestCase):
    def test_roundtrip(self):
        token = "fixture-" * 6
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "fake.sqlite"
            page = json.loads(
                (
                    Path(__file__).parents[1]
                    / "android/core/src/test/resources/representative-batch.json"
                ).read_text()
            )
            page["contract_version"] = 3
            common = {
                k: page[k]
                for k in ["contract_version", "installation_id", "record_types"]
            }
            start = page["expected_token"]
            query = dict(
                installation_id=page["installation_id"],
                record_types=",".join(page["record_types"]),
            )
            with TestClient(
                create_app(path, token), base_url="http://test" + PREFIX
            ) as client:
                self.assertEqual(client.get("sync-state").status_code, 401)
                contact = path.parent / "last-contact"
                self.assertFalse(contact.exists())
                client.headers["Authorization"] = "Bearer " + token
                self.assertEqual(
                    client.get("sync-state", params=query).json()["status"], "initial"
                )

                self.assertTrue(contact.exists())
                contact.unlink()
                self.assertEqual(client.post("batches", json={}).status_code, 422)
                self.assertTrue(contact.exists())

                def post(route, body):
                    result = client.post(route, json=body)
                    self.assertEqual(result.status_code, 200, route)
                    return result.json()

                post(
                    "sync-state/baselines",
                    dict(common, request_id="start", starting_token=start),
                )
                post("batches", page)
                self.assertTrue(post("batches", page)["replayed"])
                done = post(
                    "sync-state/baselines/complete",
                    dict(
                        common,
                        request_id="done",
                        expected_token=start,
                        baseline_generation=1,
                        ranges={
                            k: dict(start_time=0, end_time=1800000000000)
                            for k in page["record_types"]
                        },
                    ),
                )
                self.assertEqual(
                    (done["status"], done["current_token"]), ("changes", start)
                )
                change = dict(
                    page,
                    request_id="delta",
                    mode="changes",
                    next_token="new",
                    records={},
                    deletions=[dict(record_type="heart_rate", record_id="heart-1")],
                )
                post("batches", change)
                self.assertEqual(
                    client.post(
                        "batches", json=dict(change, request_id="stale")
                    ).status_code,
                    409,
                )
                self.assertEqual(
                    client.get("sync-state", params=query).json()["current_token"],
                    "new",
                )
            with sqlite3.connect(path) as db:
                self.assertEqual(
                    db.execute(
                        "select count(*) from hc_heart_rate_sample_current"
                    ).fetchone()[0],
                    0,
                )
                self.assertGreater(
                    db.execute("select count(*) from hc_heart_rate_sample").fetchone()[
                        0
                    ],
                    0,
                )
