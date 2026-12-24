export const slots = [
  { id: "read", label: "Calendar — read", scopes: ["calendar.readonly"] },
  {
    id: "edit",
    label: "Calendar — personal event changes (optional)",
    scopes: ["calendar.events"],
  },
];
export const port: number = 45822;
