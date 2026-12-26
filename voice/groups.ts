// The v1 crpier.threads.group-reader contract. Keep both plugins independently installable.
import type { SelectionRow, WorkspaceId } from "@earendil-works/pi-roam/v1";

export const groups = ["pinned", "inbox", "working", "snoozed", "settled"] as const;
export type Group = (typeof groups)[number];
export type ReadGroup = (row: SelectionRow<WorkspaceId>, now: number) => Group;
export type GroupReader = (props: { sink: { current: ReadGroup | undefined } }) => null;
