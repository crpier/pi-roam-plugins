import { lit, obj, type Static, str, union } from "@earendil-works/pi-roam/v1";

export const GoalFields = {
	objective: str({ min: 1, max: 4000 }),
	checks: str({ min: 1, max: 4000 }),
};
export const Status = union([lit("active"), lit("stopped"), lit("blocked"), lit("complete")]);
export const GoalView = obj({
	...GoalFields,
	id: str(),
	status: Status,
	note: str(),
});
export type GoalView = Static<typeof GoalView>;
