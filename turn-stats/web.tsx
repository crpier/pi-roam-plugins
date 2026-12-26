import { defineFacet, plugin, Translations } from "@earendil-works/pi-roam/v1";
import { useMessages, WarningIcon } from "@earendil-works/pi-roam/v1/web";
import { entryRenderer, type EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { IDLE_MS, type Miss } from "./detection.ts";
import { CacheWarning, type TurnStats, TurnStatsEntry, turnstats } from "./plugin.ts";
import { cacheFraction } from "./stats.ts";
import styles from "./web.module.css";

// Render historical warnings from before the merge.
const LegacyWarning = plugin("crpier.cachemiss").entry<Miss>("warning");
const messages = turnstats.messages({ en: {
	miss: (tokens: string) => `Cache miss: ${tokens} tokens re-billed`,
	idleMiss: (minutes: string, tokens: string) => `Cache miss after ${minutes}m idle: ${tokens} tokens re-billed`,
	extraCost: (usd: string) => ` (~${usd} extra)`,
	help: "Estimated from prompt size and cache reads on consecutive requests to the same model. A changed prompt prefix can also cause a miss.",
	label: "Turn stats",
	cached: (percent: string) => `${percent} cached`,
	cacheHelp: "Cache reads divided by all prompt tokens across this turn, including cache writes.",
	input: "Uncached input", output: "Output", reads: "Cache reads", writes: "Cache writes",
	modelTime: "Model requests", toolTime: "Tool execution",
	timing: (time: string, count: string) => `${time} (${count} timed)`,
	parallel: "Summed execution time. Parallel calls overlap; waits between calls are excluded.",
	missCost: "Estimated cache penalty (included)", session: "Session spend at turn end",
	sessionHelp: "Estimated across all agents, including model and tool usage, at the time this summary was saved.",
	unknown: "Unavailable",
	duration: "Elapsed time, including tools and waits",
	tokens: (count: string) => `${count} output tokens`,
	rate: (rate: string) => `${rate} tok/s`,
	rateHelp: (measured: string, total: string) => `Output tokens divided by total model response time, including time to first output, across ${measured} of ${total} responses with timing. Excludes tools and time between requests.`,
	cost: "Estimated model cost for this turn, including input, output and cache usage",
	clock: "Turn finished at",
} });

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const currency = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" });
const number = new Intl.NumberFormat();
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const dollars = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", minimumFractionDigits: 4, maximumFractionDigits: 4 });
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

function duration(ms: number): string {
	if (ms < 1000) return `${number.format(ms)} ms`;
	if (ms < 60_000) return `${decimal.format(ms / 1000)} s`;
	const seconds = Math.round(ms / 1000);
	return `${number.format(Math.floor(seconds / 60))}m ${number.format(seconds % 60)}s`;
}

function Warning({ entry: { data } }: EntryRendererProps<Miss>) {
	const { t } = useMessages(messages);
	if (!data) return null;
	const tokens = compact.format(data.tokens);
	return (
		<div className={styles.warning} data-cache-miss="" title={t("help")}>
			<span aria-hidden="true"><WarningIcon /></span>
			<span>
				{data.idleMs >= IDLE_MS ? t("idleMiss", number.format(Math.round(data.idleMs / 60_000)), tokens) : t("miss", tokens)}
				{data.extraUsd !== null && data.extraUsd >= 0.01 ? t("extraCost", currency.format(data.extraUsd)) : null}
			</span>
		</div>
	);
}

const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
function money(value: number) {
	return value > 0 && value < 0.0001 ? `<${dollars.format(0.0001)}` : dollars.format(value);
}

function Summary({ entry }: EntryRendererProps<TurnStats>) {
	const { t } = useMessages(messages);
	const s = entry.data;
	if (!s) return null;
	const d = s.details;
	const share = d ? cacheFraction(d) : null;
	const timing = (ms: number | null, measured: number, total: number) => ms === null
		? t("unknown") : t("timing", duration(ms), `${measured}/${total}`);
	const line = (
		<div className={styles.summary} data-turn-stats="" role="group" aria-label={t("label")}>
			{s.durationMs === null ? null : <span title={t("duration")}>{duration(s.durationMs)}</span>}
			<span>{t("tokens", number.format(s.outputTokens))}</span>
			{s.averageTokensPerSecond === null ? null : (
				<span title={t("rateHelp", number.format(s.measuredResponses), number.format(s.modelResponses))}>
					{t("rate", decimal.format(s.averageTokensPerSecond))}
				</span>
			)}
			<span title={t("cost")}>{money(s.costUsd)}</span>
			{share !== null && <span title={t("cacheHelp")}>{t("cached", percent.format(share))}</span>}
			{d && d.misses > 0 && <span title={t("help")} aria-label={t("missCost")}><WarningIcon /></span>}
			<time dateTime={new Date(s.endedAt).toISOString()} title={t("clock")}>{clock.format(s.endedAt)}</time>
		</div>
	);
	if (!d) return line;
	return (
		<details className={styles.stats}>
			<summary>{line}</summary>
			<dl>
				<dt>{t("input")}</dt><dd>{number.format(d.input)}</dd>
				<dt>{t("reads")}</dt><dd>{number.format(d.cacheRead)}</dd>
				<dt>{t("writes")}</dt><dd>{number.format(d.cacheWrite)}</dd>
				<dt>{t("output")}</dt><dd>{number.format(s.outputTokens)}</dd>
				<dt>{t("modelTime")}</dt><dd>{timing(d.modelMs, s.measuredResponses, s.modelResponses)}</dd>
				{d.tools > 0 && <><dt title={t("parallel")}>{t("toolTime")}</dt><dd>{timing(d.toolMs, d.measuredTools, d.tools)}</dd></>}
				{d.misses > 0 && <><dt>{t("missCost")}</dt><dd>{d.missUsd === null ? t("unknown") : money(d.missUsd)}</dd></>}
				<dt title={t("sessionHelp")}>{t("session")}</dt><dd>{d.sessionUsd === null ? t("unknown") : money(d.sessionUsd)}</dd>
			</dl>
		</details>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	entryRenderer(self, CacheWarning, Warning);
	entryRenderer(self, LegacyWarning, Warning);
	entryRenderer(self, TurnStatsEntry, Summary);
});
