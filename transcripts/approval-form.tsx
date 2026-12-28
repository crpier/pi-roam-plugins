import { reviewViews } from "./review-web.tsx";
import { accountSetup } from "./contract.ts";
export const { ApprovalForm, Activity } = reviewViews(accountSetup, {
  titles: {
    acquire:
      "Send this public URL to Supadata? Auto transcription may spend credits.",
  },
  fields: {
    url: "Video",
    find: "Find",
    cursor: "Start segment",
    complete: "Whole transcript",
  },
});
