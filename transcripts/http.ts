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
  failure?: (status: string, body: string) => Failure,
) {
  const response = await fetch(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
  });
  if (!response.ok) {
    const status = "http_" + response.status;
    if (failure) {
      // Never retain an arbitrary response on the thrown error. Limit even
      // compressed bodies after decoding and keep the original HTTP status.
      const body = await readBody(response, 16384).catch(() => "");
      throw failure(status, body);
    }
    await response.body?.cancel();
    throw new Failure(status);
  }
  return {
    text: await readBody(response, 8000000),
    headers: response.headers,
    status: response.status,
  };
}
async function readBody(response: Response, limit: number) {
  const reader = response.body?.getReader(),
    decoder = new TextDecoder();
  let size = 0,
    text = "";
  if (reader)
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new Failure("too_large");
      }
      text += decoder.decode(value, { stream: true });
    }
  return text + decoder.decode();
}
