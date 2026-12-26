import { reader } from "./read.ts";
import {
  agentTool,
  defineFacet,
  forbidden,
  obj,
  str,
  int,
  oneOf,
  opt,
  withTicks,
} from "@earendil-works/pi-roam/v1";
import {
  againWhen,
  answered,
  defineTool,
  managedPart,
  thingTools,
  againAll,
  thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ownerOnly } from "./access.ts";
import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Health } from "./contract.ts";
const blocked =
  "Health Connect unavailable: requires an owner-only session with Health enabled. Do not look for workarounds in the shell, docs or other tools. Do not return health data.";
function part(
  query: ReturnType<typeof reader>,
  allowed: () => boolean,
  workspace: WorkspaceId,
) {
  const check = async (context: Context) =>
    allowed() && (await ownerOnly(workspace, context)) && allowed();
  async function request(input: object, context: Context) {
    const authorize = async () => {
      if (!(await check(context))) throw forbidden(blocked);
    };
    await authorize();
    const data = await query(input, authorize, context.abortSignal);
    await authorize();
    return answered({ data });
  }
  return {
    prompt: [
      {
        key: "raccoon-health",
        render: async (_input: unknown, context: Context) =>
          (await check(context))
            ? 'For explicit owner requests to reconstruct their activity during a time window, use raccoon__health__tools__timeline for sleep and workouts only, alongside any other enabled timeline tools for that request. Never infer inactivity from missing data. Only on a personal health request use tools.raccoon__health__tools__read({table:"nights",start:"through_today",days:31}) directly. For sparse measurements like weight use start:"latest" and report the date. Never sum source groups or add active to total calories. Use returned *_local times and type_name for display. Flag home_fallback. For sleep compare the last row with the prior 30 primary_asleep_min values, excluding nulls and reporting coverage. Check withdrawn_sessions, candidates, unclassified minutes and baseline_complete. receiver_contact_age_min measures attempts, not successful sync; flag 180+ minutes. Distinguish missing, withdrawn and other sleep; never infer no sleep. Use sleep for individual stages and daily for trends. For larger analysis only after successful authorized reads, use the optional local dataset helper if installed. Never bypass denial. Gaps are unknown; association is not causation.'
            : blocked,
      },
    ],
    tools: [
      defineTool({
        name: agentTool(Health.name, "timeline"),
        description: `Health Connect workout and sleep session bounds, not sleep stages or proof of time asleep. Check baseline_complete and receiver_contact_age_min. Only for owner-requested activity. Pass start and end as ISO timestamps with Z or explicit UTC offsets, e.g. 2026-06-01T10:00:00+03:00. Start inclusive, end exclusive, max 31 elapsed days. Parse data as JSON. Rows have full start/end plus clipped overlap_start/overlap_end and overlap_ms. Pass next as offset until null. Keep concurrent events, never sum overlapping intervals as unique time. Distinguish reported facts from possible connections. No rows is not evidence of inactivity.`,
        parameters: obj({
          start: str({ max: 32 }),
          end: str({ max: 32 }),
          offset: opt(int({ min: 0, max: 10000000 })),
        }),
        structuredOutputSchema: obj({ data: str() }),
        execute: (input, _api, context) =>
          request({ ...input, table: "timeline" }, context),
      }),
      defineTool({
        name: agentTool(Health.name, "read"),
        description:
          "Read projected current Health Connect observations. Parse data as JSON. An error is NOT evidence of missing readings. Only rows:[] means no usable observations in this window. For temperature distinguish skin deltas (skin) from absolute body temperature (temperature). table daily for summaries or specific series. start YYYY-MM-DD or today (forward), or through_today (ending today), 1–31 days, the configured home zone. New series weight through speed also accept latest (window ending at last record start, not necessarily recent). Weight and masses kg, body_fat/oxygen %, height m, bmr kcal/day rate, respiration breaths/min, temperature °C. Skin is sample delta °C, not absolute; speed m/s. Group numbers identify distinct origins within ONE response only, 0 unknown. Never combine sources. Distance m, elevation gain m, floors and burned kcal are per-source daily observed subtotals, null on overlap, invalid or cross-day intervals. covered_min vs day_min checks time coverage only. Total includes active; do not add them. nights: longest session >=90 min overlapping 00:00–07:00 by wake date is a heuristic; flag multiple candidates, check sleep for split nights. Other sessions are possible naps. Withdrawn means previously received, now marked deleted, not necessarily deleted on phone. Sleep by wake date; asleep_min only observed stages, session_min includes awake. Steps only observed aggregate buckets by start, not complete totals unless full day covered. Exercise by start; type_name decoded locally from type_code. Pulse sample mean is NOT resting; resting only explicit. HRV RMSSD ms. Unix ms for elapsed time; *_local ISO timestamps use recorded offsets, steps use one bucket offset, home_fallback uses the configured home zone. Day grouping stays the configured home zone. Missing is unknown; overlapping sessions may double count. baseline_complete does not guarantee coverage or freshness.",
        parameters: obj({
          table: oneOf(
            "daily",
            "nights",
            "sleep",
            "steps",
            "exercise",
            "pulse",
            "hrv",
            "resting",
            "weight",
            "body_fat",
            "height",
            "bmr",
            "oxygen",
            "lean_mass",
            "bone_mass",
            "body_water",
            "respiration",
            "temperature",
            "distance",
            "active_calories",
            "total_calories",
            "elevation",
            "floors",
            "skin",
            "speed",
          ),
          start: str(),
          days: int(),
        }),
        structuredOutputSchema: obj({ data: str() }),
        execute: (input, _api, context) => request(input, context),
      }),
    ],
  };
}
export default defineFacet((_host, self) => {
  thingTools(self, Health, {
    tools: () => [],
    description: "Read Health Connect summaries on request.",
  });
  const query = reader("/run/raccoon-analysis.sock");
  let current: object | undefined;
  thingHarness(self, Health, (things, { here }) => {
    const nearest = things.at(-1);
    current = nearest;
    if (!nearest) return {};
    const ref = nearest.ref;
    const use = withTicks(ref, "use");
    if (!use) return {};
    const allowed = () =>
      current === nearest &&
      here.info.value.present &&
      ref.state.value.kind === "live" &&
      ref.granted.has("use") &&
      !use.disabled.value.includes("analyze");
    return {
      ...managedPart(use.disabled.value),
      ...(!use.disabled.value.includes("analyze")
        ? part(query, allowed, here.info.value.workspace)
        : { prompt: [{ key: "raccoon-health-off", render: () => blocked }] }),
      again: againAll(
        againWhen([use.disabled], (off) => off.join(",")),
        againWhen([here.info], (info) => info.present && info.private),
      ),
    };
  });
});
