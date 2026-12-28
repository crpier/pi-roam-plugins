// Generated from provider-sdk/rules.ts by scripts/provider-sdk.mjs. Edit the source.
export function mode(rules: string[], id: string) {
  return rules.includes(id)
    ? "allow"
    : rules.includes("ask:" + id)
      ? "ask"
      : "never";
}
export function ruleSet(controls: readonly { slot: string; id: string }[]) {
  return (slot: string, rules: unknown): rules is string[] => {
    if (!Array.isArray(rules)) return false;
    const known = new Set(
      controls.filter((c) => c.slot === slot).map((c) => c.id),
    );
    const seen = new Set<string>();
    for (const value of rules) {
      if (typeof value !== "string" || value.startsWith("ask:scheduled:"))
        return false;
      const id = value.replace(/^ask:/, "");
      if (seen.has(id) || !known.has(id)) return false;
      seen.add(id);
    }
    return known.size > 0;
  };
}
