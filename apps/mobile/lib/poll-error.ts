//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Copy for a failed ballot. A server error message is never printed verbatim:
 * the card shows one short sentence derived from the error code, so a sidecar
 * or storage string ("this source does not allow bot voting on native polls")
 * can never leak into the UI again.
 */

import { isApiError } from "@ppipac/client-core";

import { translateCurrent } from "./i18n/locales";
import type { ChatSource, Poll } from "./types";

/**
 * Map a rejected vote to human copy. `cause` is either an `ApiError` from the
 * client (mapped by code/status, message ignored) or an error the app itself
 * raised with copy meant for people (offline notice, validation hint).
 */
export function voteErrorMessage(cause: unknown, source?: ChatSource | null): string {
  if (isApiError(cause)) {
    if (cause.status === 0) {
      return cause.code === "timeout"
        ? translateCurrent("err.timeout")
        : translateCurrent("err.voteOffline");
    }
    switch (cause.code) {
      case "unsupported_capability":
        // WhatsApp-only feature, or a poll that cannot be voted on the network.
        return translateCurrent("err.voteUnavailable");
      case "poll_secret_unavailable":
        return translateCurrent("err.voteSecretUnavailable");
      case "poll_closed":
      // The poll aged out of the bridge cache, or WhatsApp no longer accepts
      // ballots for it: the server answers 410 `gone` for both.
      case "gone":
        return translateCurrent("err.votePollClosed");
      case "already_voted":
        return translateCurrent("err.alreadyVoted");
      case "bad_request":
        return translateCurrent("err.badChoice");
      case "bridge_unavailable":
        return translateCurrent(
          source && source !== "whatsapp"
            ? "err.voteBridgeDownOther"
            : "err.voteBridgeDown",
        );
      case "account_not_found":
        return translateCurrent("err.accountNotFound");
      default:
        break;
    }
    switch (cause.status) {
      case 401:
        return translateCurrent("err.sessionEnded");
      case 410:
        // A bare 410 without the `gone` code still means the poll is gone.
        return translateCurrent("err.votePollClosed");
      case 423:
        return translateCurrent("err.vaultLocked");
      case 502:
        return translateCurrent(
          source && source !== "whatsapp"
            ? "err.voteBridgeDownOther"
            : "err.voteBridgeDown",
        );
      default:
        return translateCurrent("err.voteNotSaved");
    }
  }
  // Non-ApiError errors are raised by this app (offline notice, a hint the
  // card already phrased); their message is copy, not a server string.
  if (cause instanceof Error) {
    const message = cause.message.trim();
    if (message) return message;
  }
  return translateCurrent("err.voteNotSaved");
}

/** What the card does when a ballot is rejected. */
export interface PollVoteFailure {
  /** The ballot to put back, exactly as it was before the tap. */
  selected: string[];
  /** One short sentence to show where the vote was tapped. */
  error: string;
}

/**
 * The rollback decision: a rejected ballot never stays on screen. Put the
 * previous selection back and pair it with copy derived from the error.
 */
export function pollVoteFailure(
  previous: string[],
  cause: unknown,
  source?: ChatSource | null,
): PollVoteFailure {
  return { selected: [...previous], error: voteErrorMessage(cause, source) };
}

/**
 * The poll to put back in the cache after a rejected ballot.
 *
 * The pre-vote poll is always the rollback: a refused vote must not stay
 * cached even when the follow-up read also fails (offline, bridge down). A
 * fresh server poll, when one did arrive, wins so the card shows the server's
 * real ballot and totals.
 */
export function rollbackPollVote(
  original: Poll | null | undefined,
  fresh: Poll | null | undefined,
): Poll | null | undefined {
  return fresh ?? original;
}
