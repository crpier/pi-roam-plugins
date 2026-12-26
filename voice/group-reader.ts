import { plugin } from "@earendil-works/pi-roam/v1";
import type { GroupReader } from "./groups.ts";

// Registry identity is name + version, not a package import from another plugin.
export const GroupReaders = plugin("crpier.threads").registry<never, GroupReader>(
  "group-reader", { version: 1 },
);
