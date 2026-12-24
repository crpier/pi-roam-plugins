export const slots = [
  {
    id: "mail",
    label: "Gmail — read, organize and draft",
    scopes: ["gmail.readonly", "gmail.messages.modify", "gmail.drafts.create"],
  },
  {
    id: "labels",
    label: "Gmail — create and rename labels (optional)",
    scopes: ["gmail.labels"],
  },
];
export const port: number = 45821;
