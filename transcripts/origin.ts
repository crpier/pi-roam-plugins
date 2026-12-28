// Generated from provider-sdk/origin.ts by scripts/provider-sdk.mjs. Edit the source.
import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import {
  LiveDoc,
  type Tx,
  type ConversationId,
} from "@earendil-works/pi-roam/v1/worker";
// Called from the trusted tool implementation, never exposed in its schema.
// A scheduler envelope is meaningful only on a placed input from our scheduler.
export async function origin(tx: Tx, conversation: ConversationId) {
  const inputs = (await tx.doc(LiveDoc, conversation)).run?.inputs ?? [];
  let known: { kind: "interactive" | "scheduled"; person: string } | undefined;
  for (const id of inputs) {
    const submission = await tx.submission(id);
    if (submission?.type !== "input" || submission.status !== "placed")
      return null;
    const entry = await tx.entry(submission.entry);
    const author = inputAuthor(entry);
    let kind: "interactive" | "scheduled", person: string;
    if (author?.kind === "person") {
      kind = "interactive";
      person = author.person;
    } else if (
      author?.kind === "plugin" &&
      author.plugin === "crpier.scheduler"
    ) {
      const message = entry?.model?.[0];
      if (message?.role !== "user") return null;
      const first =
        typeof message.content === "string"
          ? message.content
          : saidParts(message.content, entry)[0];
      const text =
        typeof first === "string"
          ? first
          : first?.type === "text"
            ? first.text
            : "";
      kind = "scheduled";
      person = /^owner: (\S+)\r?\n/.exec(text)?.[1] ?? "";
    } else return null;
    if (!person || (known && (known.kind !== kind || known.person !== person)))
      return null;
    known = { kind, person };
  }
  return known ?? null;
}
