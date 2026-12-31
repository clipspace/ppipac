/**
 * Audio state for the opened web media viewer's video surface.
 *
 * Opening a video/reel always tries to play with sound first. When the browser
 * blocks unmuted autoplay (`NotAllowedError`), playback falls back to muted
 * autoplay with a visible "Tap to unmute" affordance; the first user gesture
 * then unmutes once. An explicit manual mute always wins and is never undone
 * by later gestures.
 */
export interface VideoAudioState {
  muted: boolean;
  /** Show the friendly "Tap to unmute" button until the user's first gesture. */
  needsTapToUnmute: boolean;
  /** The user explicitly muted via the controls; preserve it across gestures. */
  manualMute: boolean;
}

export const INITIAL_VIDEO_AUDIO: VideoAudioState = {
  muted: false,
  needsTapToUnmute: false,
  manualMute: false,
};

/** True for the browser's blocked-unmuted-autoplay rejection. */
export function isAutoplayBlocked(cause: unknown): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "name" in cause &&
    (cause as { name?: unknown }).name === "NotAllowedError"
  );
}

/**
 * Audio state to apply before the first automatic play attempt: sound on by
 * default, unless the user already muted manually while the video loaded.
 */
export function prepareAutoplayAudio(state: VideoAudioState): VideoAudioState {
  if (state.manualMute) {
    return { muted: true, needsTapToUnmute: false, manualMute: true };
  }
  return { muted: false, needsTapToUnmute: false, manualMute: false };
}

export interface AutoplayRejectionRecovery {
  state: VideoAudioState;
  /** Retry playback with `muted = true`, then show the tap-to-unmute button. */
  fallbackToMuted: boolean;
}

/**
 * Resolve a rejected autoplay `play()` promise. Only `NotAllowedError` on an
 * unmuted attempt falls back; every other failure is left to the caller and
 * no raw browser error is surfaced.
 */
export function recoverFromAutoplayRejection(
  state: VideoAudioState,
  cause: unknown,
): AutoplayRejectionRecovery {
  if (!isAutoplayBlocked(cause) || state.manualMute) {
    return { state, fallbackToMuted: false };
  }
  return {
    state: { muted: true, needsTapToUnmute: true, manualMute: false },
    fallbackToMuted: true,
  };
}

/**
 * First tap/click/keypress after the muted autoplay fallback: unmute once.
 * Once the badge is cleared (or audio was muted manually), later gestures are
 * no-ops so the user's explicit mute stays muted.
 */
export function unmuteOnUserGesture(state: VideoAudioState): VideoAudioState {
  if (!state.needsTapToUnmute) return state;
  return { muted: false, needsTapToUnmute: false, manualMute: false };
}

/**
 * Explicit mute/unmute control. Toggling from the muted fallback unmutes and
 * clears the badge; muting sets `manualMute` so gestures cannot undo it.
 */
export function toggleManualMute(state: VideoAudioState): VideoAudioState {
  const muted = !state.muted;
  return { muted, needsTapToUnmute: false, manualMute: muted };
}
