// Generated from provider-sdk/http.ts by scripts/provider-sdk.mjs. Edit the source.
export class Failure extends Error {}
export function requireThat(
  ok: unknown,
  status = "invalid_request",
): asserts ok {
  if (!ok) throw new Failure(status);
}
export async function bounded(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
  timeout = 12000,
) {
  const response = await fetch(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Failure("http_" + response.status);
  }
  const reader = response.body?.getReader(),
    decoder = new TextDecoder();
  let size = 0,
    text = "";
  if (reader)
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 8000000) {
        await reader.cancel();
        throw new Failure("too_large");
      }
      text += decoder.decode(value, { stream: true });
    }
  return {
    text: text + decoder.decode(),
    headers: response.headers,
    status: response.status,
  };
}
