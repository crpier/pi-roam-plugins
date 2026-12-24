import { plugin } from "@earendil-works/pi-roam/v1";

export const inlineWidgets = plugin("crpier.inline-widgets");
export const namespace = "crpier__inline_widgets";
export const renderTool = "crpier__inline_widgets__render";
export const InlineRender = inlineWidgets.entry<{
  workspace: string;
  widget: string;
  version: number;
  title: string;
}>("render");
