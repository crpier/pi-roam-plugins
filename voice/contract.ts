import {
  obj,
  method,
  str,
  oneOf,
  Server,
  WorkspaceId,
  bool,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { voice } from "./plugin.ts";
export const Recent = voice.selection("recent", {
  kinds: [SessionWorkspace],
  depth: "below",
  sort: [{ by: "touchedAt", dir: "desc" }],
});
export const Broker = voice.remote("broker", {
  version: 2,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    record: method(
      obj({
        call: str({ min: 36, max: 36 }),
        batch: str({ min: 1, max: 16384 }),
      }),
      bool(),
    ),
    configured: method(obj({}), bool()),
    configure: method(obj({ key: str({ max: 512 }) }), bool()),
    connect: method(
      obj({
        engine: oneOf("live", "realtime"),
        voice: oneOf("marin", "cedar"),
        model: str({ min: 1, max: 90 }),
        sdp: str({ min: 1, max: 65536 }),
      }),
      obj({ sdp: str(), error: str() }),
    ),
    create: method(obj({ name: str({ min: 1, max: 120 }) }), WorkspaceId),
  },
});

// Keep the vault broker's contract stable across upgrades. This endpoint is
// deliberately only for the signed-in owner UI, not the voice model.
export const History = voice.remote("history", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    save: method(obj({ snapshot: str({ max: 180000 }) }), bool()),
    find: method(
      obj({ q: str({ max: 200 }), before: str({ max: 64 }) }),
      str(),
    ),
    read: method(obj({ id: str({ max: 64 }) }), str()),
    remove: method(obj({ id: str({ max: 64 }) }), bool()),
    review: method(
      obj({ id: str({ max: 64 }), workspace: WorkspaceId }),
      bool(),
    ),
  },
});
