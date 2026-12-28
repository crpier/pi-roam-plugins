// Generated from provider-sdk/owner.ts by scripts/provider-sdk.mjs. Edit the source.
import {
  NO_THING,
  ShareList,
  ThingsList,
  sessionOf,
  type PersonId,
  type WorkspaceId,
  type Ctx,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";

// Private only changes inheritance. Check actual audiences, including a direct
// role on the transcript's agent, and never rely on a previously cached yes.
export async function sessionOwner(
  workspace: WorkspaceId,
  ctx: Ctx<PiRoamPrincipal>,
): Promise<PersonId | undefined> {
  try {
    const agents = await (
      await ctx.get(ThingsList, { workspace, kind: AgentKind.name, from: "" })
    ).list.watch(ctx);
    try {
      const rows = agents.value.rows;
      if (rows.length !== 1) return undefined;
      let id: PersonId | undefined;
      for (const thing of [NO_THING, rows[0]!.thing]) {
        const watch = await (
          await ctx.get(ShareList, { workspace, thing })
        ).list.watch(ctx);
        try {
          const audience = watch.value.rows;
          const person = audience.find(
            (r) => r.owner && r.party.kind === "person",
          )?.party;
          if (person?.kind !== "person" || (id && id !== person.person))
            return undefined;
          id = person.person;
          if (
            audience.filter((r) => r.owner && r.party.kind === "person")
              .length !== 1 ||
            audience.some(
              (r) =>
                !(r.owner && r.party.kind === "person") &&
                !(
                  r.party.kind === "agent" &&
                  r.party.session === sessionOf(workspace)
                ),
            )
          )
            return undefined;
        } finally {
          await watch.stop();
        }
      }
      return id;
    } finally {
      await agents.stop();
    }
  } catch {
    return undefined;
  }
}
