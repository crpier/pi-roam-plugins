import {
	allow,
	bool,
	checkValue,
	constant,
	contribute,
	defineFacet,
	deny,
	eq,
	int,
	invalid,
	lt,
	method,
	obj,
	PersonId,
	query,
	SessionId,
	sleep,
	str,
	until,
	uuidv7,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { Scheduler } from "./contract.ts";
import { hasTime, IDLE_MS, targets } from "./idle.ts";
import { compactIdle, busy, deliver, PermanentDeliveryError, workspaceOf } from "./delivery.ts";
import { create, iso, type Job, message, parse, record, requestId, update, view } from "./jobs.ts";
import { schedulerPlugin } from "./plugin.ts";
import { installZones, ZoneStore } from "./zone-server.ts";

const Store = schedulerPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		arm: method(obj({ session: SessionId, answer: int() }), bool()),
		invoke: method(obj({ session: SessionId, person: str(), op: str(), args: str() }), str()),
	},
});
const Rows = schedulerPlugin.table("schedules", {
	version: 1,
	columns: { id: str(), owner: str(), wake: int(), data: str() },
	key: ["id"],
	indexes: { by_owner: ["owner"], by_wake: ["wake"] },
});
const Pending = schedulerPlugin.table("pending-compactions", {
	version: 1,
	columns: { session: SessionId, answer: int(), wake: int() },
	key: ["session"],
	indexes: { by_wake: ["wake"] },
});
const off = Number.MAX_SAFE_INTEGER;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
export default defineFacet((host) => {
	installZones(host);
	host.serve(
		Scheduler,
		(_params, _principal, { session }, self) => {
			const store = self.get(Store, {});
			return {
				arm: ({ answer }, ctx) => store.arm({ session, answer }, ctx),
				invoke: (args, ctx) => store.invoke({ ...args, session }, ctx),
			};
		},
		{
			admit: (_params, p) =>
				constant(
					p.kind === "worker"
						? allow({ session: p.session })
						: deny("Scheduler is only available to session workers"),
				),
		},
	);
	host.serve(Store, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const zones = self.get(ZoneStore, {});
		const rows = self.table(Rows);
		const sending = new Set<string>();
		function save(tx: Tx, j: Job) {
			tx.put(rows, {
				id: j.id,
				owner: j.owner,
				wake: j.state === "active" ? (j.retryAt ?? j.due) : off,
				data: JSON.stringify(j),
			});
		}
		async function read(tx: Tx, id: string, owner: string): Promise<Job> {
			const row = await tx.get(rows, { id });
			if (!row || row.owner !== owner) throw invalid("args", "Schedule not found");
			return JSON.parse(row.data);
		}
		const queue = self.query(
			rows,
			query(Rows)
				.where((r) => lt(r.wake, off))
				.orderBy((r) => r.wake, "asc")
				.orderBy((r) => r.id, "asc"),
			8,
		);
		self.onLive(async (ctx) => {
			async function dispatch(id: string, owner: string) {
				sending.add(id);
				try {
					const j = await self.tx((tx) => read(tx, id, owner), ctx);
					if (j.state !== "active" || (j.retryAt ?? j.due) > Date.now()) return;
					const persist = () => self.tx(async (tx) => save(tx, j), ctx);
					const server = runtime.value.host;
					try {
						if (j.previous) {
							const state = await busy(server, j.previous.session, j.previous.requestId);
							const same = j.target.type === "existing_session" && j.target.session_id === j.previous.session;
							if (state === "queued" || (state === "running" && !same)) {
								j.retryAt = Date.now() + 5000;
								await persist();
								return;
							}
						}
						const session = await deliver(
							server,
							{
								owner,
								workspace: j.workspace,
								session:
									j.destination ?? (j.target.type === "existing_session" ? j.target.session_id : undefined),
								title: j.target.type === "new_session" ? (j.target.title ?? j.name) : undefined,
								requestId: requestId(j),
								text: message(j, Date.now()),
							},
							async (session) => {
								j.destination = session;
								await persist();
							},
						);
						record(j, Date.now(), { session });
					} catch (error) {
						ctx.abortSignal?.throwIfAborted();
						record(j, Date.now(), {
							error: errorText(error),
							permanent: error instanceof PermanentDeliveryError,
						});
					}
					await persist();
				} finally {
					sending.delete(id);
				}
			}
			while (!ctx.abortSignal?.aborted) {
				const due = await until(queue, (q) => q.length > 0, ctx);
				const wait = due[0]!.wake - Date.now();
				if (wait > 0) {
					await sleep(Math.min(wait, 5000), ctx);
					continue;
				}
				await Promise.all(due.filter((r) => r.wake <= Date.now()).map((r) => dispatch(r.id, r.owner)));
				// Allow the committed live query to catch up before reading its head again.
				await sleep(100, ctx);
			}
		});
		const pending = self.table(Pending);
		const checks = self.query(
			pending,
			query(Pending)
				.orderBy((r) => r.wake, "asc")
				.orderBy((r) => r.session, "asc"),
			1,
		);
		async function nextPrompt(tx: Tx, session: SessionId) {
			for await (const row of tx.rows(
				rows,
				query(Rows)
					.where((r) => lt(r.wake, off))
					.orderBy((r) => r.wake, "asc")
					.orderBy((r) => r.id, "asc"),
			)) {
				if (targets(JSON.parse(row.data), session)) return row.wake;
			}
			return undefined;
		}
		// Separate routine: waking a cold session must never delay prompt delivery.
		self.onLive(async (ctx) => {
			while (!ctx.abortSignal?.aborted) {
				const [check] = await until(checks, (q) => q.length > 0, ctx);
				if (!check) continue;
				const { session, answer, wake } = check;
				const remaining = wake - Date.now();
				if (remaining > 0) {
					await sleep(Math.min(remaining, 5000), ctx);
					continue;
				}
				const eligible = await self.tx(async (tx) => {
					const current = await tx.get(pending, { session });
					if (current?.answer !== answer || current.wake !== wake) return false;
					const next = await nextPrompt(tx, session);
					return hasTime(next, Date.now());
				}, ctx);
				if (eligible) await compactIdle(runtime.value.host, session, answer);
				await self.tx(async (tx) => {
					const current = await tx.get(pending, { session });
					if (current?.answer === answer && current.wake === wake) tx.delete(pending, { session });
				}, ctx);
				await sleep(100, ctx);
			}
		});
		return {
			arm: ({ session, answer }, ctx) =>
				self.tx(async (tx) => {
					const prior = await tx.get(pending, { session });
					if (prior && prior.answer >= answer) return false;
					const next = await nextPrompt(tx, session);
					const now = Date.now();
					if (next === undefined || next <= now) return false;
					tx.put(pending, { session, answer, wake: now + IDLE_MS });
					return true;
				}, ctx),
			invoke: async ({ person, session, op, args }, ctx) => {
				if (checkValue(PersonId, person) !== undefined) throw invalid("args", "Invalid scheduler owner");
				const zone = await zones.read({ person }, ctx);
				const timezone = zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
				const workspace = op === "create" ? await workspaceOf(runtime.value.host, session) : undefined;
				return self.tx(async (tx) => {
					const now = Date.now();
					const result = (data: object) =>
						JSON.stringify({
							now: iso(now),
							timezone,
							local_time: new Date(now).toLocaleString("sv-SE", { timeZone: timezone }),
							...data,
						});
					if (op === "list" || op === "history") {
						const id = op === "history" ? parse("history", args).id : undefined;
						const jobs: Job[] = [];
						if (id) jobs.push(await read(tx, id, person));
						else
							for await (const row of tx.rows(
								rows,
								query(Rows).where((r) => eq(r.owner, person)),
							))
								jobs.push(JSON.parse(row.data));
						if (op === "history")
							return result({
								history: jobs
									.flatMap((j) => j.history.map((event) => ({ id: j.id, name: j.name, ...event })))
									.sort((a, b) => b.at.localeCompare(a.at))
									.slice(0, 100),
							});
						return result({
							schedules: jobs
								.filter((j) => !["cancelled", "completed"].includes(j.state))
								.sort((a, b) => a.due - b.due)
								.map(view),
						});
					}
					let job: Job;
					try {
						if (op === "create") job = create(parse("create", args), person, session, workspace!, uuidv7(), now);
						else if (op === "update" || op === "cancel") {
							const patch = parse(op, args);
							const prior = await read(tx, patch.id, person);
							if (sending.has(prior.id)) throw new Error("Delivery in progress. Try again shortly.");
							job = op === "cancel" ? { ...prior, state: "cancelled" } : update(prior, patch, session, now);
						} else throw new Error("Unknown scheduler operation");
						if (
							job.target.type === "existing_session" &&
							checkValue(SessionId, job.target.session_id) !== undefined
						)
							throw new Error("Invalid destination session ID");
					} catch (error) {
						throw invalid("args", errorText(error));
					}
					save(tx, job);
					return result({ schedule: view(job) });
				}, ctx);
			},
		};
	});
	contribute(host, schedulerPlugin.id("clock"), (self) => {
		self.get(Store, {});
	});
});
