import { type EpochMs, NO_TIME, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { useHeldEach } from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { AnswerTime } from "./contract.ts";

type Times = ReadonlyMap<ConversationKey, EpochMs>;
const TimesContext = createContext<Times>(new Map());
const fields = ["at"] as const;
const ambiguous = (r: SubagentRow) => r.run.kind === "idle" && r.lastActivityAt === NO_TIME;

export function Recovery({
	session,
	rows,
	children,
}: {
	session: SessionId;
	rows: readonly SubagentRow[];
	children: ReactNode;
}) {
	const params = useMemo(
		() => rows.filter(ambiguous).map(({ conversation }) => ({ session, conversation })),
		[session, rows],
	);
	const holds = useHeldEach(AnswerTime, params, fields);
	// Derive the map from the current holds instead of scheduling a parent update from each result's layout effect.
	const times = useMemo(() => {
		const next = new Map<ConversationKey, EpochMs>();
		for (const [index, hold] of holds.entries()) {
			if (hold.kind !== "ready") continue;
			const { at } = hold.held.data;
			if (at !== NO_TIME) next.set(params[index]!.conversation, at);
		}
		return next;
	}, [holds, params]);
	return <TimesContext.Provider value={times}>{children}</TimesContext.Provider>;
}
export function useRecovered(rows: readonly SubagentRow[]) {
	const times = useContext(TimesContext);
	return useMemo(
		() =>
			rows.map((row) => {
				const at = times.get(row.conversation);
				return at && ambiguous(row) ? { ...row, lastActivityAt: at } : row;
			}),
		[rows, times],
	);
}
