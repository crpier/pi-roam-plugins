import { defineFacet } from "@earendil-works/pi-roam/v1";
import {
  mentionExpander,
  type ExpandAt,
} from "@earendil-works/pi-roam/v1/worker/mentions";
import { background, Spoken, type Excerpt } from "./handoff.ts";

function here(s: Excerpt, at: ExpandAt) {
  return (
    s.session === at.objects.here.info.value.workspace &&
    s.conversation === at.conversation
  );
}
export default defineFacet((_host, self) => {
  mentionExpander(self, Spoken, {
    ids: () => [],
    available: (s, at) => ({ kind: here(s, at) ? "readable" : "unavailable" }),
    async expand(s, at) {
      if (!here(s, at)) return { kind: "unavailable" };
      return {
        kind: "expanded",
        attributes: [],
        content: [{ type: "text", text: background(s) }],
      };
    },
  });
});
