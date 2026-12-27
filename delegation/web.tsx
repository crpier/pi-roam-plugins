import { defineFacet, type Static, Translations } from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	ErrorLine,
	type MakeProps,
	RowList,
	RowNote,
	SmartToyIcon,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type Config, DelegationKind, defaults, messages, type Options } from "./contract.ts";

type Patch = Static<typeof Options>;
function Fields({
	value,
	set,
	make = false,
}: {
	value: Static<typeof Config>;
	set?: (patch: Patch) => void;
	make?: boolean;
}) {
	const { t } = useMessages(messages);
	const Row = make ? CheckRow : SwitchRow;
	return (
		<>
			<RowNote>{t("note")}</RowNote>
			<RowList>
				<Row
					checked={value.enabled}
					label={t("enabled")}
					onChange={set ? (enabled) => set({ enabled }) : undefined}
				/>
			</RowList>
			<label>
				{t("depth")}{" "}
				<select
					value={value.maxDepth}
					disabled={!set}
					onChange={(e) => set?.({ maxDepth: Number(e.currentTarget.value) })}
				>
					{[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
						<option key={n}>{n}</option>
					))}
				</select>
			</label>
		</>
	);
}
function Settings({ held, readOnly }: ThingSettingsProps<typeof DelegationKind>) {
	const config = useWatch(held.can.read?.config),
		edit = held.can.edit,
		action = useAction(held);
	if (!config) return null;
	return (
		<>
			<Fields
				value={config}
				set={
					edit && !readOnly && !action.pending
						? (change) => action.run((ctx) => edit.configure(change, ctx))
						: undefined
				}
			/>
			<ErrorLine text={action.error} />
		</>
	);
}
function Make({ blocked, onState, prefill }: MakeProps<Patch>) {
	const [value, set] = useState({ ...defaults, ...prefill });
	useMakeState(onState, () => ({ kind: "ready", input: value }), [value]);
	return <Fields make value={value} set={blocked ? undefined : (patch) => set({ ...value, ...patch })} />;
}
export default defineFacet((_host, self) => {
	thingPage(self, DelegationKind, {
		title: messages.message("title"),
		icon: SmartToyIcon,
		views: [],
		configuration: true,
		make: { component: Make },
		settings: { component: Settings },
		hiddenLine: messages.message("hidden"),
	});
	self.contribute(Translations, messages.translations);
});
