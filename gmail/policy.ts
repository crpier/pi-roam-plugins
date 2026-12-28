export const controls = [
  { slot: "mail", id: "draft", label: "Create unsent drafts" },
  { slot: "mail", id: "file", label: "Archive and apply or remove labels" },
  { slot: "labels", id: "manage", label: "Create and rename labels" },
] as const;

export function validRules(slot: string, rules: unknown): rules is string[] {
  if (!Array.isArray(rules)) return false;
  const known = controls
    .filter((c) => c.slot === slot)
    .map((c) => c.id as string);
  const ids = rules.map((r) =>
    typeof r === "string" ? r.replace(/^ask:/, "") : "",
  );
  return (
    known.length > 0 &&
    new Set(ids).size === ids.length &&
    ids.every((id) => known.includes(id))
  );
}
export function mode(rules: string[], id: string) {
  return rules.includes(id)
    ? "allow"
    : rules.includes("ask:" + id)
      ? "ask"
      : "never";
}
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
