import type { SelectionRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useLayoutEffect } from "react";
import { type Group, groupOf } from "./grouping.ts";
import { threadsPlugin } from "./plugin.ts";
import { useWaiting } from "./use-waiting.ts";

// Optional page API. Only classify the consumer's own selection rows. Never expose
// request contents or run the sidebar's auto-settle / wake effects for a reader.
type ReadGroup = (row: SelectionRow<WorkspaceId>, now: number) => Group;
export function GroupReader({ sink }: { sink: { current: ReadGroup | undefined } }) {
	const { waiting, ready } = useWaiting();
	useLayoutEffect(() => {
		if (!ready) return;
		sink.current = (row, now) => groupOf(row, waiting.get(row.row), now);
		return () => { sink.current = undefined; };
	}, [sink, waiting, ready]);
	return null;
}

export const GroupReaders = threadsPlugin.registry<never, typeof GroupReader>("group-reader", { version: 1 });
