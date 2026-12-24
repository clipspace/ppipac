//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * The first-run design picker: who sees it, when it is done, and the five cards.
 *
 * The step is one screen between signing up (or signing in) and the inbox. It
 * exists because the appearance modes were only discoverable inside Settings:
 * a new account met whatever the device default was and never learned that
 * five looks, YORD first as the default, and the original ppipac palette, are
 * there.
 *
 * State is device-local, like every other display choice, and lives in its own
 * file (`ppipac-onboarded.txt`) so no existing preference changes meaning:
 *
 * - `ppipac-appearance-v2.txt` stays "which mode", written by the card tap;
 *   an older `ppipac-appearance.txt` is migrated once on read;
 * - `ppipac-palette.txt` stays the user's palette, never written here;
 * - `ppipac-scheme.txt` stays System / Light / Dark;
 * - `ppipac-onboarded.txt` is `open` while the picker is on screen and `done`
 *   once the user confirms or skips.
 *
 * The two values matter. A card tap has to persist the mode immediately *and*
 * reload the app so it really repaints, so the stored mode cannot be the signal
 * that the step is over — that would send a user who tapped WhatsApp straight
 * to the inbox before they could compare anything. `open` is written on the
 * first tap, and the gate honours it until the user presses the button.
 *
 * Who sees it (`needsOnboarding`, all cases testable):
 *
 * | file   | mode stored | shown |
 * |--------|-------------|-------|
 * | absent | no          | yes — fresh install or a new account |
 * | absent | yes         | no  — a look chosen in Settings before this screen |
 * | open   | either      | yes — resume, the step was started and not finished |
 * | done   | either      | no  — a skip is a decision too |
 *
 * So a second login on the same device never sees it again (the files are per
 * device, not per account) and a fresh install sees it exactly once even though
 * the account already exists on the server.
 *
 * The picker is re-enterable from Appearance settings; re-entry only renders
 * the screen and never clears `done`. A killed app resumes where it was: `open`
 * sends it back to the picker with the applied look still selected, `done` goes
 * straight to the inbox.
 */

import { File, Paths } from "expo-file-system";

import {
  APPEARANCES,
  hasStoredAppearanceMode,
  type AppearanceMode,
} from "./appearance";
import type { Palette } from "./palettes";

/** Its own file, for the reason in the header: no preference changes meaning. */
const ONBOARDING_FILE = "ppipac-onboarded.txt";
/** The picker was opened and a look was applied; the button was not pressed. */
const OPEN = "open";
/** Confirmed or skipped. Anything else (or a missing file) is "never offered". */
const DONE = "done";

export type OnboardingState = "absent" | "open" | "done";

/**
 * What this process wrote, when the device could not be written to (the web
 * smoke build). Without it the route gate would bounce straight back into the
 * picker — a trap. On a real device the file is what survives a killed app.
 */
let stateThisRun: OnboardingState | null = null;

function onboardingFile(): File | null {
  try {
    return new File(Paths.document, ONBOARDING_FILE);
  } catch {
    return null;
  }
}

function writeState(state: OnboardingState): void {
  stateThisRun = state;
  try {
    const file = onboardingFile();
    if (!file) return;
    file.writeSync(state);
  } catch {
    // `stateThisRun` still lets the user through this run.
  }
}

/** Read on the render that decides the route; a missing file means "not yet". */
export function readOnboardingState(): OnboardingState {
  if (stateThisRun) return stateThisRun;
  try {
    const file = onboardingFile();
    if (!file || !file.exists) return "absent";
    const stored = file.textSync().trim();
    return stored === DONE ? "done" : stored === OPEN ? "open" : "absent";
  } catch {
    return "absent";
  }
}

/** Convenience for callers that only care whether the step is finished. */
export function readOnboarded(): boolean {
  return readOnboardingState() === "done";
}

/**
 * A card tap: the mode is about to be stored, so record that the step is in
 * progress. Idempotent, and it never downgrades `done` — a replay from Settings
 * must not turn a finished step back into a first run.
 */
export function markOnboardingOpen(): void {
  if (readOnboardingState() === "done") return;
  writeState("open");
}

/**
 * Mark the step done. Synchronous and idempotent: confirming again, or opening
 * the picker from Settings, cannot un-finish it.
 */
export function markOnboarded(): void {
  writeState("done");
}

/**
 * Pure predicate over the four cases in the header, so they are testable
 * without a device.
 */
export function needsOnboarding(state: {
  onboarding: OnboardingState;
  modeStored: boolean;
}): boolean {
  if (state.onboarding === "done") return false;
  if (state.onboarding === "open") return true;
  // Never offered: a stored mode means the user already picked a look through
  // Settings before this screen shipped. Showing the picker would be nagging.
  return !state.modeStored;
}

/** The route gate's question. Reads two files, called once per layout render. */
export function shouldShowOnboarding(): boolean {
  return needsOnboarding({
    onboarding: readOnboardingState(),
    modeStored: hasStoredAppearanceMode(),
  });
}

export interface OnboardingChoice {
  id: AppearanceMode;
  /** Card title; the original says so out loud. */
  name: string;
  note: string;
  /** Short chip next to the title; "Default" on YORD, "Original" on ppipac. */
  tag: string;
  original: boolean;
}

/** Short chip next to a card title, shared by the pickers. */
export function appearanceTag(id: AppearanceMode): string {
  if (id === "yord") return "Default";
  if (id === "ppipac") return "Original";
  return "";
}

/**
 * The five cards, in a fixed order with YORD first as the default and ppipac
 * as the original. ppipac's note is built from the palette the user actually
 * has, so a custom palette is named rather than replaced by a stock
 * description.
 */
export function onboardingChoices(palette: Palette): OnboardingChoice[] {
  return APPEARANCES.map((mode) => {
    if (mode.id === "yord") {
      return {
        id: mode.id,
        name: mode.name,
        note: mode.note,
        tag: appearanceTag(mode.id),
        original: false,
      };
    }
    if (mode.id !== "ppipac") {
      return {
        id: mode.id,
        name: mode.name,
        note: mode.note,
        tag: appearanceTag(mode.id),
        original: false,
      };
    }
    return {
      id: mode.id,
      name: `${mode.name} — the original`,
      note: `The original ppipac look — ${palette.name.toLowerCase()}: ${palette.note.toLowerCase()}. Follows your palette.`,
      tag: appearanceTag(mode.id),
      original: true,
    };
  });
}
