import { mode, ruleSet } from "./rules.ts";
export { mode };
export const controls = [
  { slot: "mail", id: "scheduled:read", label: "Read mail and labels" },
  { slot: "mail", id: "scheduled:label", label: "Apply a label" },
  { slot: "mail", id: "scheduled:archive", label: "Archive a message" },

  { slot: "mail", id: "draft", label: "Create unsent drafts" },
  { slot: "mail", id: "file", label: "Archive and apply or remove labels" },
  { slot: "labels", id: "manage", label: "Create and rename labels" },
] as const;

export const validRules = ruleSet(controls);
export function decision(slot: string, op: unknown, rules: unknown) {
  if (!validRules(slot, rules)) return "never";
  switch (op) {
    case undefined:
    case "status":
    case "ids":
    case "search":
    case "labels":
    case "thread":
    case "read":
      return slot === "mail" ? "allow" : "never";
    case "labelStatus":
      return slot === "labels" ? "allow" : "never";
    case "draft":
      return mode(rules, "draft");
    case "archive":
    case "file":
    case "label":
    case "unlabel":
      return mode(rules, "file");
    case "create":
    case "rename":
      return mode(rules, "manage");
    default:
      return "never";
  }
}
export function allowed(slot: string, op: unknown, rules: unknown) {
  return decision(slot, op, rules) === "allow";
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
export const successStatuses = [
  "connected",
  "updated",
  "ready",
  "draft_created",
];

export const defaults = (_slot: string): string[] => [];

export function scheduledDecision(slot: string, op: unknown, rules: unknown) {
  if (!validRules(slot, rules)) return "never";
  if (
    slot === "mail" &&
    typeof op === "string" &&
    ["status", "ids", "search", "labels", "thread", "read"].includes(op) &&
    rules.includes("scheduled:read")
  )
    return "allow";
  if (
    slot === "mail" &&
    typeof op === "string" &&
    ["label"].includes(op) &&
    rules.includes("scheduled:label")
  )
    return "allow";
  if (
    slot === "mail" &&
    typeof op === "string" &&
    ["archive"].includes(op) &&
    rules.includes("scheduled:archive")
  )
    return "allow";
  return "never";
}
