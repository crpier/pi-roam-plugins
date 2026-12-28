import { randomUUID } from "node:crypto";
import type { RequestOutcome } from "@earendil-works/pi-roam/v1";

// One in-memory proposal per call. No argument or credential is put in a Pi request.
export type Scope = { person: string; workspace: string; thing: string };
type Proposal = Scope & {
  raw: string;
  revision: string;
  token: string;
  expires: number;
  confirmation: string;
  claimed: boolean;
};
export function reviews(lifetime: number) {
  const pending = new Map<string, Proposal>();
  function current(ticket: string) {
    const entry = pending.get(ticket);
    return entry && entry.expires > Date.now() ? entry : undefined;
  }
  function remove(ticket: string) {
    pending.delete(ticket);
  }
  return {
    open(scope: Scope, raw: string, ref: { revision: string; token: string }) {
      if (pending.size >= 64) throw Error("Too many reviews");
      const ticket = randomUUID();
      pending.set(ticket, {
        ...scope,
        raw,
        revision: ref.revision,
        token: ref.token,
        expires: Date.now() + lifetime,
        confirmation: randomUUID(),
        claimed: false,
      });
      setTimeout(() => remove(ticket), lifetime).unref();
      return ticket;
    },
    preview(ticket: string, person: string) {
      const p = current(ticket);
      if (!p || p.person !== person) return null;
      return { raw: p.raw, confirmation: p.confirmation, expires: p.expires };
    },
    claim(ticket: string, scope: Scope) {
      const p = current(ticket);
      if (
        !p ||
        p.claimed ||
        p.person !== scope.person ||
        p.workspace !== scope.workspace ||
        p.thing !== scope.thing
      )
        return;
      p.claimed = true;
      return p;
    },
    settle(
      ticket: string,
      outcome: RequestOutcome | { kind: "gone" | "open" },
    ) {
      const p = current(ticket);
      remove(ticket);
      if (
        !p?.claimed ||
        outcome.kind !== "resolved" ||
        outcome.answers.length !== 1
      )
        return false;
      const [answer] = outcome.answers;
      return (
        answer?.person === p.person &&
        typeof answer.answer === "object" &&
        answer.answer !== null &&
        "confirmation" in answer.answer &&
        answer.answer.confirmation === p.confirmation
      );
    },
    remove,
  };
}

export const operations = [
  "status",
  "labelStatus",
  "ids",
  "search",
  "labels",
  "thread",
  "read",
  "archive",
  "label",
  "unlabel",
  "file",
  "draft",
  "create",
  "rename",
];
export function outcomeOf(result: string) {
  const { status } = JSON.parse(result);
  if (["connected", "updated", "ready", "draft_created"].includes(status))
    return "completed";
  if (
    [
      "permission_denied",
      "uncertain",
      "not_connected",
      "declined",
      "expired",
      "review_unavailable",
      "batch_requires_single",
    ].includes(status)
  )
    return status as string;
  return "failed";
}
