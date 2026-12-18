/**
 * Pure Gen Z mode state: the persisted flag, the "asked once" flag and the
 * two transitions. Storage lives in `gen-z.ts`; keeping the decisions here
 * makes them testable without a device.
 */

/** Stable kv key; there is one record: { enabled, asked }. */
export const GEN_Z_STORE_KEY = "ppipac.genZMode.v1";

export interface GenZModeState {
  /** Whether reactions and the picker use the Gen Z emoji set. Default off. */
  enabled: boolean;
  /** Whether the first-login prompt has been answered (or dismissed). */
  asked: boolean;
}

export const DEFAULT_GEN_Z_STATE: GenZModeState = Object.freeze({
  enabled: false,
  asked: false,
});

/** Lenient parse: anything but an explicit true falls back to the default. */
export function parseGenZState(value: unknown): GenZModeState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_GEN_Z_STATE };
  }
  const record = value as Record<string, unknown>;
  return {
    enabled: record.enabled === true,
    asked: record.asked === true,
  };
}

/** The prompt is shown until it has been answered once. */
export function shouldAskGenZ(state: GenZModeState): boolean {
  return !state.asked;
}

/** Answering the prompt sets the mode and records that we must not ask again. */
export function answerGenZ(
  _state: GenZModeState,
  enable: boolean,
): GenZModeState {
  return { enabled: enable, asked: true };
}

/** Settings toggle: switch the palette without touching the asked flag. */
export function setGenZEnabled(
  state: GenZModeState,
  enabled: boolean,
): GenZModeState {
  if (state.enabled === enabled) return state;
  return { ...state, enabled };
}
