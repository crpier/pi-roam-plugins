// A batch is an ordered series of independent requests, never a transaction.
export async function change(
  input: { op: string; id?: string; ids?: string[] },
  allowed: () => Promise<boolean>,
  call: (x: object) => Promise<string>,
) {
  const { ids, ...rest } = input;
  if (ids === undefined) return call(rest);
  if (
    !["archive", "label", "unlabel", "file"].includes(rest.op) ||
    rest.id !== undefined ||
    !ids.length ||
    ids.length > 10 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !/^[a-zA-Z0-9_:-]{1,64}$/.test(id))
  )
    return JSON.stringify({ status: "invalid_request" });
  const verified: string[] = [];
  for (const id of ids) {
    if (!(await allowed()))
      return JSON.stringify({
        status: "stopped",
        verified,
        remaining: ids.slice(verified.length),
      });
    let result;
    try {
      result = JSON.parse(await call({ ...rest, id }));
    } catch {}
    if (!verified.length && result?.status === "batch_requires_single")
      return JSON.stringify(result);
    if (result?.status !== "updated" || result.id !== id)
      return JSON.stringify({
        status: "incomplete",
        verified,
        unverified: id,
        remaining: ids.slice(verified.length + 1),
        warning: "Verify in Gmail. Never replay the batch.",
      });
    verified.push(id);
  }
  return JSON.stringify({ status: "verified", verified });
}
