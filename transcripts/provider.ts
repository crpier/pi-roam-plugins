import { apiKey } from "./auth.ts";
import { randomUUID } from "node:crypto";
import { bounded, Failure, requireThat as check } from "./http.ts";
export const slotFor = (_r: unknown) => "key";
export const configure = apiKey("key");
// Only inspect status. Do not retain, parse or display account details.
export async function testConnection(
  slot: string,
  key: string,
  signal: AbortSignal,
) {
  if (slot !== "key") return "Invalid slot";
  try {
    const response = await fetch("https://api.supadata.ai/v1/me", {
      headers: { "x-api-key": key, Accept: "application/json" },
      redirect: "error",
      signal,
    });
    await response.body?.cancel();
    switch (response.status) {
      case 200:
        return "Connected · Supadata accepted the key. No video submitted.";
      case 401:
      case 403:
        return "Access denied. Check or replace the Supadata key.";
      case 429:
        return "Rate limited. Check Supadata usage and try later.";
      default:
        return "Supadata check failed. Try later.";
    }
  } catch {
    return "Could not reach Supadata. Check the network and try later.";
  }
}
const video = /^[\w-]{11}$/;
const paths = new Map([
  ["x.com", /^\/\w+\/status\/\d+$/],
  ["tiktok.com", /^\/@[\w.-]+\/video\/\d+$/],
  ["instagram.com", /^\/(?:p|reel|tv)\/[\w-]+$/],
  ["facebook.com", /^\/(?:[\w.-]+\/videos|reel)\/\d+$/],
  ["fb.watch", /^\/[\w-]+$/],
]);
function canonical(raw: string) {
  check(typeof raw === "string" && raw.length <= 2048);
  const youtube = (id: string) => "https://www.youtube.com/watch?v=" + id;
  if (video.test(raw)) return youtube(raw);
  check(
    /^https:\/\/[a-z\d.-]+\//i.test(raw) && !/[\\\s]/.test(raw),
    "Use a public HTTPS video permalink",
  );
  const url = new URL(raw);
  let host = url.hostname.replace(/^(www\.|m\.)/, "");
  const path = url.pathname.replace(/\/+$/, ""),
    v = url.searchParams.get("v") ?? "";
  if (host === "youtube.com" || host === "youtu.be") {
    const id =
      host === "youtu.be"
        ? path.slice(1)
        : path === "/watch"
          ? v
          : (path.match(/^\/(?:embed|shorts|live)\/([\w-]+)$/)?.[1] ?? "");
    check(video.test(id), "Invalid YouTube video ID");
    return youtube(id);
  }
  if (host === "facebook.com" && path === "/watch" && /^\d+$/.test(v))
    return "https://www.facebook.com/watch/?v=" + v;
  if (host === "twitter.com") host = "x.com";
  check(paths.get(host)?.test(path), "Unsupported video URL");
  return "https://" + host + path;
}
type Cache = (
  source: string,
  expect: string,
  state: string,
  value: string,
) => Promise<{ state: string; value: string }>;
type Segment = {
  text: string;
  offset: number | null;
  duration: number | null;
  lang: string | null;
};
type Transcript = {
  segments: Segment[];
  lang: string | null;
  availableLangs: string[];
  fetchedAt: number;
};
function normalize(data: any): Transcript {
  const items =
    typeof data.content === "string" ? [{ text: data.content }] : data.content;
  check(Array.isArray(items), "Invalid transcript");
  const segments: Segment[] = [];
  for (const item of items) {
    check(typeof item.text === "string", "Invalid segment");
    const text = item.text as string;
    for (let i = 0; i < text.length;) {
      let end = i + 2000;
      if (/[\uD800-\uDBFF]/.test(text[end - 1] ?? "")) end--;
      segments.push({
        text: text.slice(i, end),
        offset: Number.isFinite(item.offset) ? item.offset : null,
        duration: Number.isFinite(item.duration) ? item.duration : null,
        lang: typeof item.lang === "string" ? item.lang.slice(0, 40) : null,
      });
      i = end;
    }
  }
  check(segments.length, "Empty transcript");
  return {
    segments,
    lang: typeof data.lang === "string" ? data.lang.slice(0, 40) : null,
    availableLangs: Array.isArray(data.availableLangs)
      ? data.availableLangs
          .filter((x: unknown) => typeof x === "string" && x.length <= 40)
          .slice(0, 150)
      : [],
    fetchedAt: Math.floor(Date.now() / 1000),
  };
}
export const completeLimit = 128000;
// One snapshot, no per-page requests. Group caption fragments with their first
// offset so ordinary summaries fit without repeating segment metadata.
function whole(data: Transcript, source: string, cached: boolean) {
  const blocks: { offset: number | null; text: string }[] = [];
  const total = data.segments.length;
  const tooLarge = {
    status: "too_large",
    source,
    total,
    cached,
    error: "Use cacheOnly:true without complete and follow next from cursor 0.",
  };
  let length = 0;
  for (let i = 0; i < total; i += 10) {
    const group = data.segments.slice(i, i + 10);
    const text = group.map((s) => s.text).join(" ");
    length += text.length;
    if (length > completeLimit) return tooLarge;
    blocks.push({ offset: group[0]!.offset, text });
  }
  const result = {
    status: "ready",
    complete: true,
    source,
    cached,
    lang: data.lang,
    fetchedAt: data.fetchedAt,
    total,
    blocks,
    next: null,
  };
  return JSON.stringify(result).length <= completeLimit ? result : tooLarge;
}
async function handle(
  r: {
    url: string;
    find?: string;
    cursor?: number;
    complete?: boolean;
    cacheOnly?: boolean;
    pollOnly?: boolean;
  },
  secret: string,
  signal: AbortSignal,
  cache: Cache,
  permitted?: () => Promise<boolean>,
  presenceOnly = false,
) {
  const source = canonical(r.url),
    { find = "", cursor = 0, complete = false, cacheOnly = false } = r;
  check(
    Number.isSafeInteger(cursor) &&
      cursor >= 0 &&
      typeof find === "string" &&
      find.length <= 150 &&
      typeof complete === "boolean" &&
      typeof cacheOnly === "boolean" &&
      (!complete || (!cursor && !find)),
  );
  const term = find.toLowerCase();
  // Recheck the live grant after any local guard queue, before claiming.
  if (signal.aborted || (permitted && !(await permitted())))
    return { status: "permission_denied" };
  if (presenceOnly) {
    const row = await cache(source, "presence", "", "");
    return { status: row.state === "ready" ? "ready" : "not_ready" };
  }
  function page(data: Transcript, cached: boolean) {
    if (complete) return whole(data, source, cached);
    const segments = [];
    let next: number | null = null,
      size = 0;
    for (let i = cursor; i < data.segments.length; i++) {
      const s = data.segments[i]!;
      if (!s.text.toLowerCase().includes(term)) continue;
      size += JSON.stringify(s).length;
      if (segments.length && (size > 13000 || segments.length >= 80)) {
        next = i;
        break;
      }
      segments.push({ index: i, ...s });
    }
    return {
      ...data,
      source,
      cached,
      status: "ready",
      segments,
      total: data.segments.length,
      next,
    };
  }
  // Commit an owner-scoped, unique submission claim before the billable call.
  const claim = "submitting:" + randomUUID(),
    pending = { status: "pending", retryAfterSeconds: 5 };
  const { state, value } =
    cursor || cacheOnly || r.pollOnly
      ? await cache(source, "read", "", "")
      : await cache(source, "", claim, String(Date.now()));
  if (state === "ready") return page(JSON.parse(value), true);
  if (cacheOnly)
    return {
      status: "not_cached",
      jobSaved: state === "poll",
      error: "No ready transcript in this cache. No provider request made.",
    };
  if (
    state.startsWith("submitting:") &&
    state !== claim &&
    Date.now() - Number(value) < 55000
  )
    return pending;
  check(state, "Not cached. Start at cursor 0");
  const poll = state === "poll";
  check(
    poll || state === claim,
    "Previous submission failed or unconfirmed. Verify with Supadata; do not resubmit.",
  );
  if (poll) check(/^[\w-]{1,200}$/.test(value));
  const suffix = poll
    ? "/" + value
    : "?" + new URLSearchParams({ url: source, text: "false", mode: "auto" });
  try {
    const response = await bounded(
      "https://api.supadata.ai/v1/transcript" + suffix,
      { headers: { "x-api-key": secret, Accept: "application/json" } },
      signal,
      22000,
    );
    check(
      [200, 202].includes(response.status),
      "Unexpected response; do not resubmit",
    );
    let d = JSON.parse(response.text);
    if (poll) {
      if (["queued", "active"].includes(d.status)) return pending;
      if (d.status === "failed") {
        await cache(source, state, "failed", "");
        throw new Failure("Transcription job failed");
      }
      check(d.status === "completed", "Provider job not ready");
      d = d.result ?? d;
    } else if ("jobId" in d) {
      check(
        typeof d.jobId === "string" && /^[\w-]{1,200}$/.test(d.jobId),
        "Invalid job; do not resubmit",
      );
      await cache(source, state, "poll", d.jobId);
      return pending;
    }
    const data = normalize(d);
    const saved = await cache(source, state, "ready", JSON.stringify(data));
    check(saved.state === "ready", "Job changed");
    return page(JSON.parse(saved.value), false);
  } catch (e) {
    if (!poll) {
      const refused =
        e instanceof Failure &&
        /^http_(400|401|402|403|404|429)$/.test(e.message);
      await cache(source, state, refused ? "" : "uncertain", "");
    }
    throw e;
  }
}
export async function execute(
  r: Parameters<typeof handle>[0],
  secret: string,
  signal: AbortSignal,
  cache: Cache,
  permitted?: () => Promise<boolean>,
) {
  try {
    return JSON.stringify(await handle(r, secret, signal, cache, permitted));
  } catch (e) {
    return JSON.stringify({
      error:
        e instanceof Failure
          ? e.message
          : "Transcript unavailable; submission may be billable. No automatic retry.",
    });
  }
}

// Same canonicalization and exclusion/legacy gate as a normal read. No secret,
// no transcript body and no acquisition fallback, even on a guard error.
export async function availability(
  ids: unknown,
  signal: AbortSignal,
  cache: Cache,
) {
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > 10 ||
    !ids.every((id) => typeof id === "string" && video.test(id))
  )
    return JSON.stringify({ status: "invalid_request" });
  const states = [];
  for (const url of ids) {
    signal.throwIfAborted();
    const result = await handle(
      { url, cacheOnly: true },
      "",
      signal,
      cache,
      undefined,
      true,
    );
    states.push(
      result.status === "ready" || result.status === "not_ready"
        ? result.status
        : "unknown",
    );
  }
  return JSON.stringify({ status: "ready", states });
}
