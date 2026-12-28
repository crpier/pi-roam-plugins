// Generated from provider-sdk/review-contract.ts by scripts/provider-sdk.mjs. Edit the source.
import {
  method,
  Server,
  editor,
  obj,
  str,
  type Plugin,
} from "@earendil-works/pi-roam/v1";
export const lifetime = 300_000;
export function changeRequest<P extends string>(
  plugin: Plugin<P>,
  service: string,
) {
  return plugin.request("confirm-change", {
    version: 1,
    input: obj({ ticket: str({ max: 64 }) }),
    answer: obj({ confirmation: str({ max: 64 }) }),
    raisedBy: "agents",
    workerRaise: true,
    notice: false,
    answeredBy: { atLeast: editor },
    lasts: lifetime,
    describe: () => `Review a ${service} change`,
    waiting: `Waiting for ${service} approval`,
  });
}

export function setupContract<P extends string>(plugin: Plugin<P>) {
  return plugin.remote("setup", {
    version: 1,
    params: {},
    hostAddress: () => Server(),
    admission: obj({}),
    state: {},
    methods: {
      configure: method(
        obj({
          action: str({ max: 16 }),
          slot: str({ max: 16 }),
          value: str({ max: 16384 }),
        }),
        str(),
      ),
    },
  });
}
