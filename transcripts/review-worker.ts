// Generated from provider-sdk/review-worker.ts by scripts/provider-sdk.mjs. Edit the source.
import type { Context } from "@earendil-works/pi-roam/v1";
import { raiseAsAgents } from "@earendil-works/pi-roam/v1/worker";
import type { changeRequest } from "./review-contract.ts";

export async function requestChange(
  consent: ReturnType<typeof changeRequest>,
  input: object,
  call: (input: object, context: Context) => Promise<string>,
  context: Context,
) {
  const result = await call(input, context);
  const next = JSON.parse(result);
  if (next.status !== "ask") return result;
  const { request } = await raiseAsAgents(
    consent,
    {
      input: { ticket: next.ticket },
      to: [next.person],
      why: "Review the exact change. Approval applies once.",
    },
    context,
  );
  return call({ resume: next.ticket, request }, context);
}
