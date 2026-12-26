import { defineFacet, plugin, Translations } from "@earendil-works/pi-roam/v1";
import { useMessages, WarningIcon } from "@earendil-works/pi-roam/v1/web";
import { entryRenderer, type EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { CacheWarning, type Notice, type TurnStats, TurnStatsEntry, turnstats } from "./plugin.ts";
import { cacheFraction, severity } from "./stats.ts";
import styles from "./web.module.css";

// Render historical warnings from before the merge.
const LegacyWarning = plugin("crpier.cachemiss").entry<Notice>("warning");
const messages = turnstats.messages({ en: {
	miss: (gap: string, tokens: string) => `Cache miss after ${gap}: ~${tokens} tokens`,
	extraCost: (usd: string) => ` · ~${usd} extra`,
	help: "Estimated from prompt size and cache reads on consecutive requests to the same model. A changed prompt prefix can also cause a miss.",
	label: "Turn stats",
	oneMiss: "1 cache miss", manyMisses: (count: string) => `${count} cache misses`,
	oneWarning: "1 cache warning", warnings: (count: string) => `${count} cache warnings`,
	legacy: "Older summary: only displayed warnings counted. Repeat misses may be missing.",
	minor: "Minor", moderate: "Moderate", severe: "Severe",
	impact: (share: string) => `${share} of turn cost`,
	thresholds: "Estimated penalty as a share of turn cost: minor below 5%, moderate 5–20%, severe above 20%.",
	request: "Request", expected: "Est. reusable", read: "Reused", missed: "Missed", penalty: "Est. cost",
	gap: "Request gap", partial: "Partial reuse", full: "No reuse",
	cause: "Cause unknown. A changed prompt prefix or provider behavior can reduce reuse. A long request gap may mean cache expiry.",
	caption: "Cache misses · prompt tokens",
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

function requestGap(ms: number): string {
	const minutes = Math.round(ms / 60_000);
	if (minutes < 60) return duration(ms);
	const hours = `${number.format(Math.floor(minutes / 60))}h`;
	return minutes % 60 ? `${hours} ${number.format(minutes % 60)}m` : hours;
}

function Warning({ entry: { data } }: EntryRendererProps<Notice>) {
	const { t } = useMessages(messages);
	if (!data || data.quiet) return null;
	const tokens = compact.format(data.tokens);
	return (
		<div className={styles.warning} data-cache-miss="" title={t("help")}>
			<span aria-hidden="true"><WarningIcon /></span>
			<span>
				{t("miss", requestGap(data.idleMs), tokens)}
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
	const impact = d?.missRows && severity(d.missUsd, s.costUsd);
	const count = d && (d.missRows
		? d.misses === 1 ? t("oneMiss") : t("manyMisses", number.format(d.misses))
		: d.misses === 1 ? t("oneWarning") : t("warnings", number.format(d.misses)));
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
			{d && d.misses > 0 && <span title={d.missRows ? t("missCost") : t("legacy")}>
				<WarningIcon /> {count}{d.missUsd !== null && ` (~${money(d.missUsd)})`}
			</span>}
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
			{d.misses > 0 && !d.missRows && <p>{t("legacy")}</p>}
			{d.missRows && d.missRows.length > 0 && <div className={styles.breakdown}>
				{impact && <strong title={t("thresholds")}>
					{t(impact.level)} · {t("impact", percent.format(impact.share))}
				</strong>}
				<div className={styles.scroll}>
					<table>
						<caption>{t("caption")}</caption>
						<thead><tr>
							<th>{t("request")}</th><th>{t("gap")}</th><th>{t("expected")}</th>
							<th>{t("read")}</th><th>{t("missed")}</th><th>{t("penalty")}</th>
						</tr></thead>
						<tbody>{d.missRows.map(row => <tr key={row.request}>
							<th scope="row">#{row.request} · {row.read ? t("partial") : t("full")}</th>
							<td>{requestGap(row.idleMs)}</td><td>{number.format(row.read + row.tokens)}</td>
							<td>{number.format(row.read)}</td><td>{number.format(row.tokens)}</td>
							<td>{row.extraUsd === null ? t("unknown") : money(row.extraUsd)}</td>
						</tr>)}</tbody>
					</table>
				</div>
				<p>{t("cause")}</p>
			</div>}
		</details>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	entryRenderer(self, CacheWarning, Warning);
	entryRenderer(self, LegacyWarning, Warning);
	entryRenderer(self, TurnStatsEntry, Summary);
});
