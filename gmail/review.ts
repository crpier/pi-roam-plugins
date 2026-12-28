// Generated from provider-sdk/review.ts by scripts/provider-sdk.mjs. Edit the source.
import { randomUUID } from "node:crypto";
import type { RequestOutcome, ThingId } from "@earendil-works/pi-roam/v1";

// One in-memory proposal per call. No argument or credential is put in a Pi request.
export type Scope = { person: string; workspace: string; thing: string };
type Proposal = Scope & {
  raw: string;
  account: string;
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
    open(
      scope: Scope,
      raw: string,
      ref: { thing: string; revision: string; token: string },
    ) {
      if (pending.size >= 64) throw Error("Too many reviews");
      const ticket = randomUUID();
      pending.set(ticket, {
        ...scope,
        raw,
        account: ref.thing,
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

export type Rule = "allow" | "ask" | "never";
export type ActivityLine = {
  id: string;
  at: number;
  operation: string;
  rule: Rule;
  outcome: string;
};
export const historyLimit = 50;
export function recent<T extends { id: string; at: number }>(
  before: readonly T[],
  line: T,
): T[] {
  return [line, ...before.filter((r) => r.id !== line.id)]
    .sort((a, b) => b.at - a.at)
    .slice(0, historyLimit);
}

type Binding = { thing: ThingId; token: string; revision: string; rule: Rule };
type Input = Record<string, unknown>;
type Outcome = RequestOutcome | { kind: "gone" | "open" };
type Adapter = {
  scope: Scope;
  authorized(): Promise<boolean>;
  lookup(input: Input): Promise<Binding | null>;
  wait(request: string, expires: number): Promise<Outcome>;
  record(line: ActivityLine): Promise<void>;
  dispatch(
    input: Input,
    binding: Binding,
    beforeWrite: () => Promise<boolean>,
  ): Promise<string>;
};
const status = (status: string) => JSON.stringify({ status });
const failures = new Set([
  "permission_denied",
  "uncertain",
  "not_connected",
  "declined",
  "expired",
  "review_unavailable",
  "batch_requires_single",
  "pending",
  "blocked",
  "guard_unavailable",
  "not_cached",
  "too_large",
  "stale",
  "not_personal",
]);

// Instantiate once per server facet. Trusted adapter closures carry the owner and
// current permissions; neither a model nor a worker supplies the decision.
export function reviewFlow(config: {
  lifetime: number;
  operations: readonly string[];
  successStatuses: readonly string[];
  defaultOperation?: string;
  maxResult?: number;
}) {
  const store = reviews(config.lifetime);
  const known = new Set(config.operations);
  const success = new Set(config.successStatuses);
  async function run(raw: string, adapter: Adapter): Promise<string> {
    const { scope } = adapter;
    let envelope: Input;
    try {
      envelope = JSON.parse(raw);
    } catch {
      return status("invalid_request");
    }
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope))
      return status("invalid_request");
    const ticket =
      typeof envelope.resume === "string" ? envelope.resume : undefined;
    const proposal = ticket ? store.claim(ticket, scope) : undefined;
    if ("resume" in envelope && !proposal) return status("review_unavailable");
    // Resume only from the server's frozen arguments, never the second call's fields.
    const input: Input = proposal ? JSON.parse(proposal.raw) : envelope;
    const batch = input.batch === true;
    delete input.batch;
    const op = input.op === undefined ? config.defaultOperation : input.op;
    const recognized = typeof op === "string" && known.has(op);
    const line: Omit<ActivityLine, "outcome"> = {
      id: ticket || randomUUID(),
      at: Date.now(),
      operation: recognized ? op : "unsupported",
      rule: proposal ? "ask" : "never",
    };
    const log = (outcome: string) => adapter.record({ ...line, outcome });
    let dispatched = false;
    async function perform() {
      if (!recognized || !(await adapter.authorized()))
        return status("permission_denied");
      const ref = await adapter.lookup(input);
      if (!ref) return status("not_connected");
      const { rule } = ref;
      if (rule !== "allow" && rule !== "ask")
        return status("permission_denied");
      if (!proposal) line.rule = rule;
      if (proposal && ticket) {
        if (
          rule !== "ask" ||
          proposal.account !== ref.thing ||
          proposal.token !== ref.token ||
          proposal.revision !== ref.revision ||
          typeof envelope.request !== "string"
        )
          return status("permission_denied");
        const outcome = await adapter.wait(envelope.request, proposal.expires);
        if (!store.settle(ticket, outcome))
          return status(
            outcome.kind === "expired" || Date.now() >= proposal.expires
              ? "expired"
              : "declined",
          );
      } else if (rule === "ask") {
        if (batch) return status("batch_requires_single");
        line.id = store.open(scope, JSON.stringify(input), ref);
        await log("requested");
        return JSON.stringify({
          status: "ask",
          ticket: line.id,
          person: scope.person,
        });
      }
      const permitted = async () => {
        if (!(await adapter.authorized())) return false;
        const live = await adapter.lookup(input);
        return (
          !!live &&
          live.thing === ref.thing &&
          live.token === ref.token &&
          live.revision === ref.revision &&
          live.rule === rule &&
          (!proposal || Date.now() < proposal.expires)
        );
      };
      if (!(await permitted())) return status("permission_denied");
      await log("unconfirmed");
      dispatched = true;
      let used = false;
      return adapter.dispatch(input, ref, async () => {
        if (used) return false;
        used = true;
        return permitted();
      });
    }
    try {
      const result = await perform();
      if (result.length > (config.maxResult ?? 32000)) throw Error();
      const code = JSON.parse(result).status;
      // 'ask' is internal protocol, not a status a provider can manufacture.
      if (!dispatched && code === "ask") return result;
      if (code === "ask") throw Error();
      await log(
        success.has(code) ? "completed" : failures.has(code) ? code : "failed",
      );
      return result;
    } catch {
      if (!dispatched && !proposal) store.remove(line.id);
      const code = dispatched
        ? "uncertain"
        : proposal && Date.now() >= proposal.expires
          ? "expired"
          : "review_unavailable";
      await log(code).catch(() => {});
      return JSON.stringify({
        status: code,
        error: "Do not retry automatically.",
      });
    } finally {
      if (ticket) store.remove(ticket);
    }
  }
  return { preview: store.preview, run };
}
