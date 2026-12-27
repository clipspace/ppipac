/**
 * Pure decisions for the Reels press-and-hold 2× playback gesture.
 *
 * A long press on a playing video reel arms fast-forward while the finger
 * stays down. Paused, scrubbing, backgrounded/blurred/interrupted, unloaded
 * or errored reels reject the hold, so a paused clip stays paused instead of
 * being resumed by the gesture. Release and every cancellation path restore
 * normal 1× playback. Long presses in the header/caption chrome keep opening
 * the actions sheet instead of fast-forwarding.
 */

/** Hold duration before a video long press arms 2× playback. */
export const REEL_HOLD_SPEED_THRESHOLD_MS = 280;

/** Playback rate while the finger is held on a playing video reel. */
export const REEL_HOLD_SPEED_RATE = 2;

/** Normal playback rate restored on release or cancellation. */
export const REEL_NORMAL_PLAYBACK_RATE = 1;

export interface ReelHoldSpeedConditions {
  /** The page has a playable video (URL resolved, module loaded, no error). */
  isVideo: boolean;
  /** The video player is ready enough to toggle playback. */
  ready: boolean;
  /** Active page while foregrounded, focused and uninterrupted. */
  eligible: boolean;
  /** Manually paused: holds never start or resume a paused reel. */
  paused: boolean;
  /** A scrub drag is active and owns the timeline. */
  scrubbing: boolean;
}

export interface ReelHoldSpeedState {
  fastForwarding: boolean;
}

export const REEL_HOLD_SPEED_IDLE: ReelHoldSpeedState = {
  fastForwarding: false,
};

export type ReelHoldSpeedEvent =
  | { type: "holdStart"; conditions: ReelHoldSpeedConditions }
  | { type: "release" }
  | { type: "cancel" }
  | { type: "sync"; conditions: ReelHoldSpeedConditions };

/** A hold may begin only on a ready, active, playing video that is not scrubbing. */
export function canStartReelHoldSpeed(
  conditions: ReelHoldSpeedConditions,
): boolean {
  return (
    conditions.isVideo &&
    conditions.ready &&
    conditions.eligible &&
    !conditions.paused &&
    !conditions.scrubbing
  );
}

/** Map the hold state to the expo-video `player.playbackRate` value. */
export function reelHoldPlaybackRate(fastForwarding: boolean): number {
  return fastForwarding ? REEL_HOLD_SPEED_RATE : REEL_NORMAL_PLAYBACK_RATE;
}

/**
 * State machine for the hold gesture:
 * - `holdStart` arms 2× only when the reel is playing and otherwise no-ops.
 * - `sync` drops 2× as soon as any condition stops being true (pause, scrub,
 *   blur, background, sheet, page change, error or unload).
 * - `release` (finger up) and `cancel` (scroll/gesture fail/cleanup) both
 *   restore 1×; repeating either while idle is a no-op.
 */
export function reelHoldSpeedReducer(
  state: ReelHoldSpeedState,
  event: ReelHoldSpeedEvent,
): ReelHoldSpeedState {
  switch (event.type) {
    case "holdStart":
      return canStartReelHoldSpeed(event.conditions)
        ? { fastForwarding: true }
        : REEL_HOLD_SPEED_IDLE;
    case "sync":
      if (!state.fastForwarding) return state;
      return canStartReelHoldSpeed(event.conditions)
        ? state
        : REEL_HOLD_SPEED_IDLE;
    case "release":
    case "cancel":
      return state.fastForwarding ? REEL_HOLD_SPEED_IDLE : state;
  }
}

export interface ReelHoldPoint {
  x: number;
  y: number;
}

export interface ReelHoldRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ReelHoldChrome {
  /** Bottom edge of the top header row, in page coordinates. */
  headerBottom: number;
  /** Measured bottom-left author/caption block, when laid out. */
  caption: ReelHoldRect | null;
}

/**
 * Whether a long-press point lands on non-video chrome (header row or the
 * bottom-left author/caption block). Those keep the actions-sheet long press;
 * every other point on a video page is the media fast-forward surface.
 */
export function isReelChromeLongPressPoint(
  point: ReelHoldPoint | null | undefined,
  chrome: ReelHoldChrome,
): boolean {
  if (!point) return false;
  const { x, y } = point;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const headerBottom = Number.isFinite(chrome.headerBottom)
    ? chrome.headerBottom
    : 0;
  if (y >= 0 && y <= headerBottom) return true;
  const rect = chrome.caption;
  if (!rect) return false;
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return false;
  }
  return (
    x >= rect.x &&
    x <= rect.x + rect.width &&
    y >= rect.y &&
    y <= rect.y + rect.height
  );
}
