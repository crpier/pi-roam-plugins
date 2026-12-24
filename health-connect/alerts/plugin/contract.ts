import {
  arr,
  obj,
  method,
  str,
  int,
  bool,
  Server,
  type Static,
} from "@earendil-works/pi-roam/v1";
import { alerts } from "./plugin.ts";
export const Items = arr(
  obj({ id: str(), kind: str(), opened: int(), ack: bool(), resolved: int() }),
);
export type Rows = Static<typeof Items>;
export const Inbox = alerts.remote("inbox", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    list: method(obj({}), Items),
    ack: method(obj({ id: str() }), Items),
  },
});
