/**
 * Bounded retries for small remote images such as profile photos.
 *
 * A single failed request used to replace a photo with initials until its URL
 * changed, so one network blip hid it for the rest of the session. The photo
 * now gets a few more chances and only then settles on the initials. The state
 * belongs to one URL: a refreshed (newly signed) URL always starts over.
 */

/** Wait before each retry; the length is the number of retries. */
export const IMAGE_RETRY_DELAYS_MS: readonly number[] = [2_000, 10_000];

export interface ImageRetryState {
  uri: string | null;
  failures: number;
  /** `waiting` and `failed` show the fallback; only `waiting` tries again. */
  status: "showing" | "waiting" | "failed";
}

export function imageRetryStart(uri: string | null): ImageRetryState {
  return { uri, failures: 0, status: "showing" };
}

/** Record a failed load; late errors of another URL are ignored. */
export function imageRetryFailed(
  state: ImageRetryState,
  uri: string | null,
  delays: readonly number[] = IMAGE_RETRY_DELAYS_MS,
): ImageRetryState {
  const current = state.uri === uri ? state : imageRetryStart(uri);
  if (!uri || current.status !== "showing") return current;
  const failures = current.failures + 1;
  return {
    uri,
    failures,
    status: failures <= delays.length ? "waiting" : "failed",
  };
}

/** Show the image again once the wait is over. */
export function imageRetryResume(
  state: ImageRetryState,
  uri: string | null,
): ImageRetryState {
  return state.uri === uri && state.status === "waiting"
    ? { ...state, status: "showing" }
    : state;
}

/** Delay before the pending retry, or null when none is pending. */
export function imageRetryDelay(
  state: ImageRetryState,
  delays: readonly number[] = IMAGE_RETRY_DELAYS_MS,
): number | null {
  return state.status === "waiting"
    ? (delays[state.failures - 1] ?? null)
    : null;
}
