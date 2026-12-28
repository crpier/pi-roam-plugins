// Generated from provider-sdk/review-server.ts by scripts/provider-sdk.mjs. Edit the source.
import {
  arr,
  int,
  json,
  method,
  nul,
  obj,
  PersonId,
  str,
  union,
  until,
  withAbortSignal,
  type Ctx,
  type PiRoamPrincipal,
  type Plugin,
  type RequestId,
} from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf } from "@earendil-works/pi-roam/v1/server";
const entry = obj({
  id: str(),
  at: int(),
  operation: str(),
  rule: str(),
  outcome: str(),
});
export const activityMethod = method(
  obj({ person: PersonId, line: union([entry, nul()]) }),
  arr(entry),
);
export function activityTable<P extends string>(plugin: Plugin<P>) {
  return plugin.table("activity", {
    version: 1,
    columns: { person: PersonId, entries: json(arr(entry), { version: 1 }) },
    key: ["person"],
  });
}
export async function waitForReview(
  ctx: Ctx<PiRoamPrincipal>,
  request: string,
  expires: number,
) {
  const deadline = AbortSignal.timeout(Math.max(1, expires - Date.now()));
  const wait = withAbortSignal(
    ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, deadline]) : deadline,
    ctx,
  );
  return until(
    (await ctx.get(RequestOutcomeOf, { request: request as RequestId }))
      .outcome,
    (o) => o.kind !== "open",
    wait,
  );
}
