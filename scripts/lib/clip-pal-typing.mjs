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
