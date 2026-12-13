//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Copy for a failed ballot. A server error message is never printed verbatim:
 * the card shows one short sentence derived from the error code, so a sidecar
 * or storage string ("this source does not allow bot voting on native polls")
 * can never leak into the UI again.
 */

import { isApiError } from "@ppipac/client-core";

const FALLBACK = "Your vote was not saved.";
const OFFLINE = "You're offline. Try again when you're connected.";
const BRIDGE_DOWN = "The WhatsApp connection is down. Try again in a moment.";

/**
 * Map a rejected vote to human copy. `cause` is either an `ApiError` from the
 * client (mapped by code/status, message ignored) or an error the app itself
 * raised with copy meant for people (offline notice, validation hint).
 */
export function voteErrorMessage(cause: unknown): string {
  if (isApiError(cause)) {
    if (cause.status === 0) {
      return cause.code === "timeout" ? "The server did not answer in time." : OFFLINE;
    }
    switch (cause.code) {
      case "unsupported_capability":
        // WhatsApp-only feature, or a poll that cannot be voted on the network.
        return "Voting isn't available for this chat.";
      case "poll_closed":
        return "That poll is closed.";
      case "already_voted":
        return "You have already voted in this poll.";
      case "bad_request":
        return "That choice isn't valid for this poll.";
      case "bridge_unavailable":
        return BRIDGE_DOWN;
      case "account_not_found":
        return "That account is no longer on this server.";
      default:
        break;
    }
    switch (cause.status) {
      case 401:
        return "Your session has ended. Sign in again.";
      case 423:
        return "The vault is locked. Unlock to continue.";
      case 502:
        return BRIDGE_DOWN;
      default:
        return FALLBACK;
    }
  }
  // Non-ApiError errors are raised by this app (offline notice, a hint the
  // card already phrased); their message is copy, not a server string.
  if (cause instanceof Error) {
    const message = cause.message.trim();
    if (message) return message;
  }
  return FALLBACK;
}
