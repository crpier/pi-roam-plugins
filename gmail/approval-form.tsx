import { reviewViews } from "./review-web.tsx";
import { accountSetup } from "./contract.ts";
const titles: Record<string, string> = {
  draft: "Save an unsent Gmail draft",
  archive: "Archive this message",
  file: "Apply a label and archive",
  label: "Apply a label",
  unlabel: "Remove a label",
  create: "Create a Gmail label",
  rename: "Rename a Gmail label",
};
const fields: Record<string, string> = {
  id: "Message ID",
  to: "To",
  subject: "Subject",
  body: "Draft text",
  label: "Label ID",
  name: "Label name",
};
export const { ApprovalForm, Activity } = reviewViews(accountSetup, {
  titles,
  fields,
});
