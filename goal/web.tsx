import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { plugin, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	composerPart,
	type EntryRendererProps,
	entryRenderer,
	type TextSourceProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { GoalInput } from "./plugin.ts";

const web = plugin("crpier.goal");
const messages = web.messages({
	en: { commands: "Goals", start: "Start a goal or read its status", clear: "Stop and clear the current goal" },
});

function GoalSource(props: TextSourceProps) {
	const session = props.where.session;
	return session && props.where.conversation ? (
		<SessionGoalSource {...props} session={session} />
	) : (
		<NoGoalSource {...props} />
	);
}

function NoGoalSource({ query, report }: TextSourceProps) {
	useEffect(() => report({ query, items: [], done: true }), [query, report]);
	return null;
}

function SessionGoalSource({
	session,
	where,
	query,
	report,
}: TextSourceProps & { session: NonNullable<TextSourceProps["where"]["session"]> }) {
	const { t } = useMessages(messages);
	const main = useMainConversation(session);
	const conversation = main.kind === "ready" && where.conversation === main.main ? main.main : undefined;
	const hold = useHeld(AgentConversation, conversation ? { session, conversation } : undefined, []);
	const send = hold.kind === "ready" && hold.held.can.send !== undefined;
	const done = main.kind !== "loading" && hold.kind !== "loading";
	const start = t("start");
	const clear = t("clear");
	useEffect(() => {
		const items = send
			? [
					{ label: "goal", insert: "/goal ", hint: start },
					{ label: "goal clear", insert: "/goal clear", hint: clear },
				].flatMap((item) => {
					const score = rankLabel(query, item.label);
					return score > 0 ? [{ key: item.label, score, ...item }] : [];
				})
			: [];
		report({ query, items, done });
	}, [query, report, send, done, start, clear]);
	return null;
}

function GoalRun({ entry }: EntryRendererProps<{ step: number }>) {
	return <span>{entry.data.step === 0 ? "Goal run started" : `Goal follow-up ${entry.data.step}`}</span>;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	composerPart(self, {
		slot: "suggestions",
		part: web.id("goal-command"),
		trigger: { character: "/", position: "start" },
		completes: { kind: "text", title: messages.message("commands"), source: GoalSource },
	});
	entryRenderer(self, GoalInput, GoalRun);
});
