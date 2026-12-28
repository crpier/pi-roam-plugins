import { reviewViews } from "./review-web.tsx";
import { accountSetup } from "./contract.ts";
export const { ApprovalForm, Activity } = reviewViews(accountSetup, {
  titles: {
    create: "Create a private calendar event",
    edit: "Edit a personal calendar event",
  },
  fields: {
    id: "Event ID",
    summary: "Title",
    zone: "Time zone",
    updated: "Expected revision",
  },
});
