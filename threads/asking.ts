// The session whose snooze time is being asked. A row's menu item runs outside React and can't open a popup itself.
// Desktop rows register their clock menu; the rail holds the phone and custom-time sheet.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useEffect, useSyncExternalStore } from "react";

export type Asking = {
	readonly session: WorkspaceId;
	readonly name: string;
	readonly failed: boolean;
	/** Straight to a time of the person's own. */
	readonly custom?: boolean;
};

const menus = new Map<WorkspaceId, () => void>();

export function useRowSnooze(session: WorkspaceId, open: (show: boolean) => void) {
	useEffect(() => {
		const show = () => open(true);
		menus.set(session, show);
		return () => {
			if (menus.get(session) === show) menus.delete(session);
		};
	}, [session, open]);
}

let asking: Asking | undefined;
const readers = new Set<() => void>();

export function ask(next: Asking | undefined): void {
	asking = next;
	for (const changed of readers) changed();
}

const MENUS = "[role=menu], [role=dialog]";
/** How long to wait for a menu to leave before asking anyway. */
const PATIENCE = 1500;

/**
 * Asks once the menu the item was in has closed. The page's open sheets are one stack, and on a phone a row's menu is
 * a sheet: one opened over it would close with it. The drawer behind it is a dialog too, so one fewer is what counts.
 */
export function askAfterMenu(next: Asking): void {
	const desktop = !next.custom && document.querySelector("[data-coding-menu], [data-coding-context-menu]") !== null;
	const shown = document.querySelectorAll(MENUS).length;
	const since = performance.now();
	const look = () => {
		if (document.querySelectorAll(MENUS).length < shown || performance.now() - since > PATIENCE) {
			const open = desktop ? menus.get(next.session) : undefined;
			if (open) open();
			else ask(next);
		} else setTimeout(look, 16);
	};
	setTimeout(look, 0);
}

function subscribe(changed: () => void): () => void {
	readers.add(changed);
	return () => readers.delete(changed);
}

export function useAsking(): Asking | undefined {
	return useSyncExternalStore(subscribe, () => asking);
}
