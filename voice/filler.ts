// Match only a complete procedural utterance. Never strip a prefix from a
// substantive answer, guess at a topic, or apply this to caller speech.
export function filler(role: "You" | "Pi", value: string) {
  if (role !== "Pi" || value.length > 160) return false;
  const line = value
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/[,!.…—–-]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  const action = line.replace(
    /^(?:ah )?(?:sure|okay|ok|yeah|yep|absolutely|of course|gotcha|alright) /,
    "",
  );
  return (
    /^(?:sure|okay|ok|gotcha|absolutely|of course|i can help with that|(?:give me|just) (?:a|one) (?:sec|second|moment)|one (?:sec|second|moment))$/.test(
      action,
    ) ||
    /^(?:let me|lemme|i'll) (?:just )?(?:double check|check(?: (?:that|this|what we've got))?|look into (?:that|this)|look (?:that|this) up|take a look)(?: for you)?(?: now)?$/.test(
      action,
    ) ||
    /^i'm (?:just )?checking (?:that|this|your (?:projects|objectives|calendar))(?: now)?$/.test(
      action,
    )
  );
}
