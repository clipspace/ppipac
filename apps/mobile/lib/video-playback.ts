/**
 * Pure decisions for inline video playback.
 *
 * The player itself is a native view, but two things about it are worth
 * testing without a device: the box a clip fits in (never distorted) and which
 * of several mounted players is allowed to play. Only one clip plays at a
 * time; starting another pauses the previous one.
 */

export interface VideoSize {
  width?: number | null;
  height?: number | null;
}

/**
 * The clip's own width / height when the metadata carries both, else `null`.
 * `null` means "no ratio known": the caller keeps the box it already fits.
 */
export function videoAspectRatio(
  size: VideoSize | null | undefined,
): number | null {
  const width = size?.width ?? 0;
  const height = size?.height ?? 0;
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width <= 0 || height <= 0) return null;
  return width / height;
}

/** The ratio to fit with: the real one, else the square the bubble assumes. */
export function videoFitRatio(size: VideoSize | null | undefined): number {
  return videoAspectRatio(size) ?? 1;
}

/** A tap on the player starts or stops the clip; it never restarts it. */
export function playbackToggle(playing: boolean): "play" | "pause" {
  return playing ? "pause" : "play";
}

/** Clips at or under this length (seconds) replay themselves, like a GIF. */
export const SHORT_CLIP_MAX_SECONDS = 8;

/** True when the clip is short enough to loop instead of stopping at the end. */
export function shouldLoopClip(
  durationSeconds: number,
  maxSeconds: number = SHORT_CLIP_MAX_SECONDS,
): boolean {
  return (
    Number.isFinite(durationSeconds) &&
    durationSeconds > 0 &&
    durationSeconds <= maxSeconds
  );
}

/** Seconds clamped to `[0, duration]`; unknown durations clamp to 0. */
export function clampPlaybackTime(
  seconds: number,
  durationSeconds: number,
): number {
  if (!Number.isFinite(seconds)) return 0;
  const max =
    Number.isFinite(durationSeconds) && durationSeconds > 0
      ? durationSeconds
      : 0;
  return Math.min(max, Math.max(0, seconds));
}

/** Playback fraction in `[0, 1]`; a missing duration reports no progress. */
export function playbackProgress(
  currentSeconds: number,
  durationSeconds: number,
): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return 0;
  const current = clampPlaybackTime(currentSeconds, durationSeconds);
  return Math.min(1, Math.max(0, current / durationSeconds));
}

/** Where a scrub drag at `x` along a track of `width` lands in the clip. */
export function scrubTimeAt(
  x: number,
  trackWidth: number,
  durationSeconds: number,
): number {
  if (!Number.isFinite(trackWidth) || trackWidth <= 0) return 0;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return 0;
  return clampPlaybackTime((x / trackWidth) * durationSeconds, durationSeconds);
}

/**
 * Clock text for the player controls (`m:ss`, or `h:mm:ss` past an hour).
 * Unlike the metadata duration pill this truncates instead of rounding, so a
 * clip that has not finished yet never appears to be at its own end.
 */
export function formatPlaybackClock(seconds: number): string {
  const total =
    Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`
    : `${minutes}:${String(rest).padStart(2, "0")}`;
}

export interface PlaybackState {
  /** The one clip allowed to play right now. */
  activeId: string | null;
}

export type PlaybackEvent =
  | { type: "play"; id: string }
  | { type: "pause"; id: string }
  | { type: "release"; id: string };

export interface PlaybackDecision {
  /** The one clip that may play after this event. */
  activeId: string | null;
  /** A player that has to stop because another one took over. */
  pauseId: string | null;
}

/**
 * One-step arbitration: a play claims the slot (pausing whoever held it), a
 * pause of the holder frees it, and a player that never held it changes
 * nothing. `release` is a pause from a component that is going away.
 */
export function reducePlayback(
  state: PlaybackState,
  event: PlaybackEvent,
): PlaybackDecision {
  if (event.type === "play") {
    if (state.activeId === event.id) {
      return { activeId: event.id, pauseId: null };
    }
    return { activeId: event.id, pauseId: state.activeId };
  }
  if (state.activeId !== event.id) {
    return { activeId: state.activeId, pauseId: null };
  }
  return { activeId: null, pauseId: null };
}

/**
 * The runtime half of the arbitration: a map of mounted players to their
 * pause function, driven by `reducePlayback`. Every player registers on mount
 * and unregisters on unmount, so a recycled row never leaves a clip running
 * behind the list.
 */
export function createPlaybackArbiter() {
  let state: PlaybackState = { activeId: null };
  const pauses = new Map<string, () => void>();

  function apply(event: PlaybackEvent): PlaybackDecision {
    const decision = reducePlayback(state, event);
    state = { activeId: decision.activeId };
    if (decision.pauseId && decision.pauseId !== event.id) {
      pauses.get(decision.pauseId)?.();
    }
    return decision;
  }

  return {
    register(id: string, pause: () => void) {
      pauses.set(id, pause);
    },
    unregister(id: string) {
      pauses.delete(id);
      apply({ type: "release", id });
    },
    requestPlay(id: string) {
      return apply({ type: "play", id });
    },
    requestPause(id: string) {
      return apply({ type: "pause", id });
    },
    activeId() {
      return state.activeId;
    },
  };
}

export type PlaybackArbiter = ReturnType<typeof createPlaybackArbiter>;

/**
 * App-wide arbiter shared by inline chat reels, the full-screen viewer and
 * the reels pager, so playing one clip always pauses whichever clip was
 * playing before, even across surfaces.
 */
export const sharedPlaybackArbiter = createPlaybackArbiter();
