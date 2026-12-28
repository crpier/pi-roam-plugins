import { mode, ruleSet } from "./rules.ts";
export { mode };
export const controls = [
  { slot: "key", id: "scheduled:cache", label: "Read cached transcripts" },

  { slot: "key", id: "acquire", label: "Use Supadata (may cost credits)" },
];
export const defaults = (_slot: string) => ["ask:acquire"];
export const validRules = ruleSet(controls);
export const operations = ["cache", "acquire", "poll", "availability"];
export const successStatuses = ["ready"];
export function decision(slot: string, op: unknown, rules: unknown) {
  if (!validRules(slot, rules)) return "never";
  if (op === "poll" && mode(rules, "acquire") !== "never") return "allow";
  return op === "cache" || op === "availability"
    ? "allow"
    : op === "acquire"
      ? mode(rules, "acquire")
      : "never";
}

export function scheduledDecision(slot: string, op: unknown, rules: unknown) {
  if (!validRules(slot, rules)) return "never";
  if (
    slot === "key" &&
    typeof op === "string" &&
    ["cache"].includes(op) &&
    rules.includes("scheduled:cache")
  )
    return "allow";
  return "never";
}
