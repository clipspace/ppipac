// Pure request helpers for clip pal's internal typing indicator.
//
// Contract with the server endpoint added alongside the bot:
//   POST <server>/internal/agent/typing
//   headers: content-type: application/json, x-agent-token: <AGENT_TOKEN>
//   body: { user?: "<username>", is_typing: true|false }
// Same token and optional target field as /internal/agent/notify, plus the
// is_typing flag. Nothing here performs network I/O.

export const TYPING_PATH = "/internal/agent/typing";

/** JSON body for the typing endpoint; target is omitted for the default user. */
export function buildTypingPayload(target, isTyping) {
  const payload = { is_typing: Boolean(isTyping) };
  if (target) payload.user = target;
  return payload;
}

/** URL, headers and body for one typing POST. */
export function buildTypingRequest({ baseUrl, token, target, isTyping }) {
  const root = String(baseUrl || "").replace(/\/+$/, "");
  return {
    url: `${root}${TYPING_PATH}`,
    init: {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-agent-token": token,
      },
      body: JSON.stringify(buildTypingPayload(target, isTyping)),
    },
  };
}

/**
 * Send one typing POST. Best-effort: never throws, bounds latency with a
 * short timeout, and ignores older servers, network errors and missing config.
 * Returns true when a response arrived.
 */
export async function postTypingIndicator({
  baseUrl,
  token,
  target,
  isTyping,
  timeoutMs = 1500,
  fetchImpl = fetch,
}) {
  try {
    if (!token || !baseUrl) return false;
    const { url, init } = buildTypingRequest({
      baseUrl,
      token,
      target,
      isTyping,
    });
    const response = await fetchImpl(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response && typeof response.arrayBuffer === "function") {
      await response.arrayBuffer().catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Await "typing on" before starting work and "typing off" in `finally`.
 * Awaiting both avoids an off request overtaking on or being lost on exit;
 * `post` is expected to swallow its own errors (see postTypingIndicator).
 */
export async function withTypingIndicator(post, work) {
  await post(true);
  try {
    return await work();
  } finally {
    await post(false);
  }
}
