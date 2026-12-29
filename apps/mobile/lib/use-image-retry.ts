import { useCallback, useEffect, useState } from "react";

import {
  IMAGE_RETRY_DELAYS_MS,
  imageRetryDelay,
  imageRetryFailed,
  imageRetryResume,
  imageRetryStart,
} from "./image-retry";

const NO_RETRIES: readonly number[] = [];

/**
 * Bounded retry state for one remote image. Render the image only while
 * `visible`, and pass `attemptKey` as its `key` so a retry is a new request.
 */
export function useImageRetry(
  value: string | null | undefined,
  retries = true,
) {
  const delays = retries ? IMAGE_RETRY_DELAYS_MS : NO_RETRIES;
  const uri = value || null;
  const [stored, setStored] = useState(() => imageRetryStart(uri));
  const state = stored.uri === uri ? stored : imageRetryStart(uri);
  // Forget the previous photo right away: a recycled row that returns to it
  // later must try again instead of finding the old failure.
  if (state !== stored) setStored(state);
  const delay = imageRetryDelay(state, delays);

  useEffect(() => {
    if (delay === null) return;
    const timer = setTimeout(
      () => setStored((current) => imageRetryResume(current, uri)),
      delay,
    );
    return () => clearTimeout(timer);
  }, [delay, uri]);

  const onError = useCallback(
    () => setStored((current) => imageRetryFailed(current, uri, delays)),
    [delays, uri],
  );

  return {
    visible: uri !== null && state.status === "showing",
    attemptKey: `${uri ?? ""}#${state.failures}`,
    onError,
  };
}
