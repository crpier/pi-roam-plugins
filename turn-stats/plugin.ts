import { plugin } from "@earendil-works/pi-roam/v1";
import type { Miss } from "./detection.ts";
import type { TurnMetrics } from "./stats.ts";

export const turnstats = plugin("crpier.turnstats");
export const CacheWarning = turnstats.entry<Miss>("cache-warning");
export type TurnStats = TurnMetrics & { lastEntry: number };
export const TurnStatsEntry = turnstats.entry<TurnStats>("summary");
