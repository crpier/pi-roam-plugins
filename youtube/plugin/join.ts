// A missing/disabled tool, a guard refusal and a cache miss are different.
// A secondary lookup must never be able to replace rows or supply transcript text.
export async function annotate(
  raw: string,
  lookup: (ids: string[]) => Promise<unknown>,
) {
  const result = JSON.parse(raw);
  if (result.error || !Array.isArray(result.rows) || !result.rows.length)
    return raw;
  const ids = result.rows.map((r: { video: string }) => r.video);
  if (
    ids.length > 10 ||
    !ids.every(
      (id: unknown) => typeof id === "string" && /^[\w-]{11}$/.test(id),
    )
  )
    throw Error("Invalid index page");
  let states: string[] = ids.map(() => "unknown");
  try {
    const envelope = (await lookup(ids)) as { data: string };
    const answer = JSON.parse(envelope.data);
    if (
      answer.status === "ready" &&
      Array.isArray(answer.states) &&
      answer.states.length === ids.length &&
      answer.states.every(
        (s: unknown) =>
          typeof s === "string" &&
          ["ready", "not_ready", "unknown"].includes(s),
      )
    )
      states = answer.states;
  } catch {
    /* Standalone YouTube does not depend on Transcripts. */
  }
  for (let i = 0; i < ids.length; i++) result.rows[i].transcript = states[i];
  return JSON.stringify(result);
}
