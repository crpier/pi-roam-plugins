import {
	ArchivedList,
	ArchivedPlace,
	BACKGROUND_CONTEXT,
	type Ctx,
	type Host,
	isChordError,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { callerKey, Gives, SessionAccess, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { Activity } from "./activity.ts";
import { schedulerPlugin } from "./plugin.ts";

type ServerHost = Pick<Host<PiRoamPrincipal>, "root">;
type Scope = Ctx<PiRoamPrincipal>;
export class PermanentDeliveryError extends Error {}

export interface DeliveryInput {
	owner: string;
	session?: string;
	workspace: string;
	title?: string;
	requestId: string;
	text: string;
}

const deadline = () => withAbortSignal(AbortSignal.timeout(60_000), BACKGROUND_CONTEXT);

export function workspaceOf(host: ServerHost, session: string): Promise<string> {
	return host.root(async (ctx) => {
		const own = await ctx.get(Workspace, { workspace: session as SessionId });
		const { parent, kind } = own.info.value;
		if (kind !== SessionWorkspace.name || parent === null)
			throw new PermanentDeliveryError("No session parent workspace");
		return parent;
	}, deadline());
}

// WorkspaceKindOf still reports the kind of archived rows. The live World excludes them.
async function liveSession(ctx: Scope, session: SessionId): Promise<boolean> {
	const given = await ctx.get(Gives, { workspace: session, callerKey: callerKey({ kind: "server" }) });
	const answers = await until(given.answers, () => true, ctx);
	if (answers[session] === undefined) return false;
	return (await ctx.get(WorkspaceKindOf, { workspace: session })).kind.value === SessionWorkspace.name;
}

export function compactIdle(host: ServerHost, session: SessionId, answer: number) {
	return host.root(async (ctx) => {
		if (!(await liveSession(ctx, session))) return false;
		const activity = await ctx.get(Activity, { session });
		return activity.compact({ answer }, ctx);
	}, deadline());
}

export function busy(host: ServerHost, id: string, requestId: string): Promise<"queued" | "running" | "done"> {
	return host.root(async (ctx) => {
		const session = id as SessionId;
		if (!(await liveSession(ctx, session))) return "done" as const;
		const activity = await ctx.get(Activity, { session });
		return activity.status({ requestId }, ctx);
	}, deadline());
}

// Run through the creator's Workspace object, not the unrestricted server Things API.
async function create(input: DeliveryInput, ctx: Scope): Promise<SessionId> {
	const parent = await ctx.get(Workspace, { workspace: input.workspace as WorkspaceId });
	const make = withTicks(parent, "make");
	if (!make) throw new PermanentDeliveryError("Cannot create a session in this workspace");
	const result = await make.makeWorkspace(
		{ kind: SessionWorkspace.name, name: input.title || "Scheduled message", input: {} },
		ctx,
	);
	return sessionOf(result.workspace);
}

async function restore(workspace: SessionId, ctx: Scope): Promise<void> {
	const archived = await ctx.get(ArchivedPlace, { workspace });
	const parent = archived.parent.value;
	const above = await ctx.get(Workspace, { workspace: parent });
	const move = withTicks(above, "move");
	if (!move) throw new PermanentDeliveryError("Cannot restore this session");
	// ArchivedPlace alone does not distinguish an archived project from an archived session.
	const list = await ctx.get(ArchivedList, { workspace: parent, screen: uuidv7() });
	const watch = await list.list.watch(ctx);
	try {
		let page = watch.value;
		while (!page.rows.some((row) => row.workspace === workspace && row.kind === SessionWorkspace.name)) {
			if (!page.moreAfter) throw new PermanentDeliveryError("No archived session with this ID");
			await list.more(ctx);
			page = await until(list.list, (next) => next !== page, ctx);
		}
	} finally {
		await watch.stop();
	}
	await move.archiveWorkspace({ workspace, archived: false }, ctx);
}

export async function deliver(
	host: ServerHost,
	input: DeliveryInput,
	onSession: (session: string) => Promise<void>,
): Promise<string> {
	const principal = { kind: "person", person: input.owner as PersonId, name: "Scheduler" } as const;
	const context = deadline();
	try {
		const session =
			input.session === undefined
				? await host.root((ctx) => create(input, ctx), context, { principal })
				: (input.session as SessionId);
		// Checkpoint before starting the worker: all retries must use this session and request ID.
		await onSession(session);
		return await host.root(async (ctx) => {
			if (!(await liveSession(ctx, session)))
				await host.root((person) => restore(session, person), ctx, { principal });
			const access = await ctx.get(SessionAccess, { session, callerKey: callerKey(principal) });
			const canSend = (answer: { readonly ticks: readonly string[] } | null) =>
				answer?.ticks.includes("send") === true;
			if (!canSend(await until(access.answer, () => true, ctx)))
				throw new PermanentDeliveryError("No Send permission on this session");
			// Keep the permission live through worker startup and submission, like pi.html-widgets.
			const lost = new AbortController();
			const watching = new AbortController();
			try {
				void until(access.answer, (value) => !canSend(value), withAbortSignal(watching.signal, ctx)).then(
					() => lost.abort(),
					() => {
						if (!watching.signal.aborted) lost.abort();
					},
				);
				await host.root(
					async (root) => {
						const control = await root.get(SessionControl, { session });
						await control.send(
							{
								author: { kind: "plugin", plugin: schedulerPlugin.name, name: "Scheduler" },
								requestId: input.requestId,
								whenBusy: "followUp",
								text: `owner: ${input.owner}\n${input.text}`,
							},
							root,
						);
					},
					withAbortSignal(lost.signal, ctx),
				);
			} finally {
				watching.abort();
			}
			return session;
		}, context);
	} catch (error) {
		if (isChordError(error) && error.code === "forbidden")
			throw new PermanentDeliveryError(`Destination removed or access denied: ${error.message}`);
		throw error;
	}
}
