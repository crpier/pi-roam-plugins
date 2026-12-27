import { type EpochMs, NO_TIME, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useCallback, useContext, useLayoutEffect, useMemo, useState } from "react";
import { AnswerTime } from "./contract.ts";

type Times = ReadonlyMap<ConversationKey, EpochMs>;
const TimesContext = createContext<Times>(new Map());
const fields = ["at"] as const;
const ambiguous = (r: SubagentRow) => r.run.kind === "idle" && r.lastActivityAt === NO_TIME;

type Report = (key: ConversationKey, at: EpochMs) => void;
function Probe({
	session,
	conversation,
	report,
}: {
	session: SessionId;
	conversation: ConversationKey;
	report: Report;
}) {
	const hold = useHeld(AnswerTime, { session, conversation }, fields);
	const at = hold.kind === "ready" ? hold.held.data.at : NO_TIME;
	useLayoutEffect(() => {
		report(conversation, at);
		return () => report(conversation, NO_TIME);
	}, [report, conversation, at]);
	return null;
}
export function Recovery({
	session,
	rows,
	children,
}: {
	session: SessionId;
	rows: readonly SubagentRow[];
	children: ReactNode;
}) {
	const [times, set] = useState<Times>(new Map());
	const report = useCallback<Report>(
		(key, at) =>
			set((prev) => {
				if ((prev.get(key) ?? NO_TIME) === at) return prev;
				const next = new Map(prev);
				if (at === NO_TIME) next.delete(key);
				else next.set(key, at);
				return next;
			}),
		[],
	);
	return (
		<TimesContext.Provider value={times}>
			{rows.filter(ambiguous).map(({ conversation }) => (
				<Probe key={conversation} session={session} conversation={conversation} report={report} />
			))}
			{children}
		</TimesContext.Provider>
	);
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
