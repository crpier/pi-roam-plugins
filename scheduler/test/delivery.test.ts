import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, type SessionId, uuidv7, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { owner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { busy, deliver, PermanentDeliveryError, workspaceOf } from "../delivery.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
it(
	"creates a session in the originating workspace, restores archived destinations and rejects inaccessible ones",
	{ timeout: 30_000 },
	async (t) => {
		const server = await testServer({ plugins: [ROOT] }, ctx);
		t.after(() => server.close(ctx));
		const { host } = server;
		const by = await owner(server, ctx);
		const things = await host.get(Things, {}, ctx);
		const workspace = await things.pi({}, ctx);
		const input = { owner: by.person, workspace, title: "Scheduled review", requestId: uuidv7(), text: "Review." };
		let checkpoint: string | undefined;
		// Stop after creating and checkpointing a fresh session. Retrying must reuse that destination.
		await assert.rejects(
			deliver(host, input, async (id) => {
				checkpoint = id;
				throw new Error("test interruption");
			}),
			/test interruption/,
		);
		assert.ok(checkpoint);
		const session = checkpoint as SessionId;
		assert.equal(await workspaceOf(host, session), workspace);
		await assert.rejects(
			deliver(host, { ...input, session, owner: uuidv7() }, async () => {}),
			PermanentDeliveryError,
		);
		await assert.rejects(
			deliver(host, { ...input, session: uuidv7() }, async () => {}),
			PermanentDeliveryError,
		);
		const parent = await host.get(Workspace, { workspace }, ctx);
		await withTicks(parent, "move")!.archiveWorkspace({ workspace: session, archived: true }, ctx);
		assert.equal(await busy(host, session, input.requestId), "done");
		assert.equal(await deliver(host, { ...input, session }, async (id) => assert.equal(id, session)), session);
		assert.equal(await workspaceOf(host, session), workspace);
	},
);
