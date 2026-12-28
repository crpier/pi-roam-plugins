export const controls = [
  { slot: "mail", id: "draft", label: "Create unsent drafts" },
  { slot: "mail", id: "file", label: "Archive and apply or remove labels" },
  { slot: "labels", id: "manage", label: "Create and rename labels" },
] as const;

export function validRules(slot: string, rules: unknown): rules is string[] {
  return (
    Array.isArray(rules) &&
    new Set(rules).size === rules.length &&
    rules.every((id) => controls.some((c) => c.slot === slot && c.id === id))
  );
}

// Only the server derives the operation from the same input the provider receives.
export function allowed(slot: string, op: unknown, rules: unknown) {
  if (!validRules(slot, rules)) return false;
  switch (op) {
    case undefined:
    case "status":
    case "ids":
    case "search":
    case "thread":
    case "read":
    case "labels":
      return slot === "mail";
    case "labelStatus":
      return slot === "labels";
    case "draft":
      return slot === "mail" && rules.includes("draft");
    case "archive":
    case "file":
    case "label":
    case "unlabel":
      return slot === "mail" && rules.includes("file");
    case "create":
    case "rename":
      return slot === "labels" && rules.includes("manage");
    default:
      return false;
  }
}
