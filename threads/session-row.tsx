import { IconButton, SideNavigation } from "@earendil-works/elanor-react";
import { type Context, type EpochMs, type SelectionRow, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationInfo } from "@earendil-works/pi-roam/v1/sessions";
import { CheckIcon, ErrorLine, InboxIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type RailModel, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { TimeAgo, useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { createContext, memo, type ReactNode, useContext, useMemo, useRef } from "react";
import { askAfterMenu } from "./asking.ts";
import { giveBack, settle, snooze } from "./filing.ts";
import { filingOf, type Group } from "./grouping.ts";
import { ClockIcon } from "./icons.tsx";
import { heldMarks } from "./marks-held.ts";
import { messages } from "./messages.ts";
import { endOf, wakeLabel } from "./presets.ts";
import { railRowOf } from "./rail-rows.ts";
import styles from "./session-row.module.css";
import { language } from "./snooze-choices.ts";
import { SnoozeMenu } from "./snooze-menu.tsx";

type Row = SelectionRow<WorkspaceId>;

const NoLine = () => null;
const Detail = createContext<ReactNode>(null);
function RowDetail() {
	return useContext(Detail);
}

/** One row, made again only when what it shows changes. */
export const SessionRow = memo(function SessionRow({
	model,
	row,
	group,
	asks,
}: {
	readonly model: RailModel;
	readonly row: Row;
	readonly group: Group;
	readonly asks: boolean;
}) {
	const railRow = useMemo(() => railRowOf(row), [row]);
	// Keep Pi Roam's own layout, selection, menu and live session marks.
	const working = group === "working" && !asks;
	const Mark = working ? model.look(railRow).mark : undefined;
	const rowModel = useMemo<RailModel>(
		() => ({
			...model,
			look(r) {
				const look = model.look(r);
				// A native mark hides the line. Put both the clock and spinner in the mark slot.
				if (working) return { ...look, line: NoLine, mark: RowDetail };
				return { ...look, line: RowDetail, mark: asks || group === "snoozed" ? undefined : look.mark };
			},
		}),
		[model, asks, group, working],
	);
	const action = useAction();
	const run = (work: (ctx: Context) => Promise<void>) => void action.run(work);
	return (
		<SideNavigation.Item>
			<div className={styles.row} data-threads-row={row.row}>
				<Detail.Provider value={working ? (
					<span className={styles.working}>
						<WorkingTime row={row} />
						{Mark && <Mark row={railRow} />}
					</span>
				) : <Status asks={asks} group={group} row={row} />}>
					<RailRowView model={rowModel} row={railRow} />
				</Detail.Provider>
				<Place row={row} model={model} />
				<span className={styles.quick}>
					<Quick busy={action.pending} group={group} row={row} run={run} />
				</span>
			</div>
			<ErrorLine text={action.error} />
		</SideNavigation.Item>
	);
});

// A session can stay busy on a subagent alone. Tool calls move touchedAt, not the run start.
function workingSince(rows: readonly ConversationInfo[]) {
	let first: EpochMs | undefined;
	for (const { run } of rows) {
		if (run.kind !== "busy" || !run.work?.startedAt) continue;
		if (first === undefined || run.work.startedAt < first) first = run.work.startedAt;
	}
	return first;
}

function WorkingTime({ row }: { readonly row: Row }) {
	const agent = useSessionAgent(sessionOf(row.row), ["conversations"]);
	const start = agent.kind === "ready" ? workingSince(agent.held.data.conversations.rows) : undefined;
	return start === undefined ? null : <TimeAgo at={start} />;
}

/** What the session is at, or how long ago it last was at something. */
function Status({ row, group, asks }: { readonly row: Row; readonly group: Group; readonly asks: boolean }) {
	const { t } = useMessages(messages);
	if (group === "snoozed") {
		const at = wakeLabel(filingOf(row).until, Date.now(), language());
		return (
			<span className={styles.word} title={at === undefined ? t("wakesNever") : t("wakesAt", at)}>
				<ClockIcon />
				{at}
			</span>
		);
	}
	if (asks)
		return (
			<span className={styles.word} data-tone="warning">
				{t("needsYou")}
			</span>
		);
	return <TimeAgo at={row.touchedAt} />;
}

type QuickProps = {
	readonly row: Row;
	readonly group: Group;
	readonly busy: boolean;
	readonly run: (work: (ctx: Context) => Promise<void>) => void;
};

/** The buttons under a pointer: Snooze and Settle, or the way back from either. Settle waits for a run to end. */
function Quick({ row, group, busy, run }: QuickProps) {
	const { t } = useMessages(messages);
	const session = row.row;
	const failed = row.attention === "failed";
	const back = group === "snoozed" || group === "settled";
	const anchor = useRef<HTMLButtonElement>(null);
	return (
		<>
			<SnoozeMenu
				anchor={back ? anchor : undefined}
				session={session}
				busy={busy}
				choose={(time) => run((ctx) => snooze(heldMarks(), session, failed, endOf(time, Date.now()), ctx))}
				className={styles.button}
				custom={() => askAfterMenu({ session, name: row.name, failed, custom: true })}
				name={row.name}
			/>
			{back ? (
				<IconButton
					ref={anchor}
					className={styles.button}
					density="compact"
					disabled={busy}
					hierarchy="tertiary"
					aria-label={t(group === "snoozed" ? "wake" : "unsettle")}
					onClick={() => run((ctx) => giveBack(heldMarks(), session, Date.now(), ctx))}
				>
					<InboxIcon />
				</IconButton>
			) : row.attention === "working" ? null : (
				<IconButton
					aria-label={t("settleNow", row.name)}
					className={styles.button}
					density="compact"
					disabled={busy}
					hierarchy="tertiary"
					title={t("settle")}
					onClick={() => run((ctx) => settle(heldMarks(), session, row, ctx))}
				>
					<CheckIcon />
				</IconButton>
			)}
		</>
	);
}

/** The directory is independent of the status slot. */
function Place({ row, model }: { row: Row; model: RailModel }) {
	const parent = model.source.useName(row.parent);
	const where = useConversationLocation(sessionOf(row.row), undefined);
	const folder = where.kind === "ready" ? where.chosen?.folder : undefined;
	const name = folder?.split(/[/\\]/).filter(Boolean).at(-1);
	const project = row.parent !== model.root && parent.kind === "ready" ? parent.value : undefined;
	const label = name && name !== row.row ? name : project;
	return label ? (
		<span className={styles.place} data-thread-place="" title={folder ?? label}>
			{label}
		</span>
	) : null;
}
