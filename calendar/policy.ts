import { mode, ruleSet } from "./rules.ts";
export { mode };
export const controls = [
  { slot: "read", id: "scheduled:read", label: "Read calendars and events" },

  { slot: "edit", id: "create", label: "Create private events" },
  { slot: "edit", id: "edit", label: "Edit personal events" },
];
export const defaults = (slot: string) =>
  slot === "edit" ? ["ask:create", "ask:edit"] : [];
export const validRules = ruleSet(controls);
const reads = ["status", "calendars", "events", "event", "slots", "search"];
export const operations = [...reads, "editStatus", "create", "edit"];
export const successStatuses = ["connected", "ready", "verified"];
export function decision(slot: string, op: unknown, rules: unknown) {
  if (!validRules(slot, rules)) return "never";
  if (slot === "read")
    return op === undefined || (typeof op === "string" && reads.includes(op))
      ? "allow"
      : "never";
  if (slot !== "edit") return "never";
  if (op === "editStatus") return "allow";
  return op === "edit" || op === "create" ? mode(rules, op) : "never";
}

export function scheduledDecision(slot: string, op: unknown, rules: unknown) {
  if (!validRules(slot, rules)) return "never";
  if (
    slot === "read" &&
    typeof op === "string" &&
    ["status", "calendars", "events", "event", "slots", "search"].includes(
      op,
    ) &&
    rules.includes("scheduled:read")
  )
    return "allow";
  return "never";
}
