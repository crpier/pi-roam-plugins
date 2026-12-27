import {
	allow,
	constant,
	deny,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	sessionOf,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { callerKey, ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { threadsPlugin } from "./plugin.ts";
import { ThreadCreation } from "./spawn.ts";

// The caller names neither the source session nor an existing target session. Only create a new session.
export function serveThreadCreation(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		ThreadCreation,
		(_params, _caller, { source }, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				create: async ({ title, task, workspace = "current", person }, ctx) => {
					if (!title.trim() || (task !== undefined && !task.trim()))
						throw invalid("args", "Provide a title and omit empty tasks.");
					const server = runtime.value.host;
					const principal = { kind: "person", person, name: "Threads" } as const;
					const destination = await server.root(async (root) => {
						const access = await root.get(SessionAccess, { session: source, callerKey: callerKey(principal) });
						if (!(await until(access.answer, () => true, root))?.ticks.includes("send"))
							throw forbidden("No Send permission in the source session.");
						const info = (await root.get(Workspace, { workspace: source })).info.value;
						if (!info.present || info.kind !== SessionWorkspace.name || !info.parent)
							throw forbidden("No active source session.");
						const target =
							workspace === "current"
								? info.parent
								: workspace === "global"
									? await (await root.get(Things, {})).pi({}, root)
									: (workspace as WorkspaceId);
						return { target, private: info.private || target !== info.parent };
					}, ctx);
					// Apply the initiating person's normal Make permission, including the private-session restriction.
					const created = await server.root(
						async (root) => {
							const parent = await root.get(Workspace, { workspace: destination.target });
							const make = withTicks(parent, "make");
							if (!make) throw forbidden("Cannot create a thread here.");
							if (workspace !== "current" && workspace !== "global" && parent.info.value.kind !== Project.name)
								throw invalid("args", "Expected a project workspace ID.");
							const made = await make.makeWorkspace(
								{
									kind: SessionWorkspace.name,
									name: title.trim(),
									input: destination.private ? { shared: false } : {},
								},
								root,
							);
							return sessionOf(made.workspace);
						},
						ctx,
						{ principal },
					);
					const result = { session: created, workspace: destination.target, private: true };
					// A private inbox normally rejects new agent-to-agent messages. Only seed this fresh session, never
					// grant the origin a role, open the inbox or use this as a fallback for a denied broker call.
					try {
						return await server.root(async (root) => {
							const info = (await root.get(Workspace, { workspace: created })).info.value;
							if (!info.present) throw forbidden("Thread unavailable");
							result.private = info.private;
							if (info.private && task !== undefined) {
								const control = await root.get(SessionControl, { session: created });
								const access = await root.get(SessionAccess, {
									session: created,
									callerKey: callerKey(principal),
								});
								if (!(await until(access.answer, () => true, root))?.ticks.includes("send"))
									throw forbidden("No Send permission in the new session.");
								await control.send(
									{
										author: { kind: "plugin", plugin: threadsPlugin.name, name: "Threads" },
										text: task,
										requestId: uuidv7(),
										whenBusy: "followUp",
									},
									root,
								);
							}
							return result;
						}, ctx);
					} catch {
						return {
							...result,
							warning:
								"Thread created but initial delivery is unconfirmed. Check the existing thread; do not spawn again.",
						};
					}
				},
			};
		},
		{
			admit: (_params, caller) =>
				constant(
					caller.kind === "worker"
						? allow({ source: caller.session })
						: deny("Only session workers can create threads."),
				),
		},
	);
}
