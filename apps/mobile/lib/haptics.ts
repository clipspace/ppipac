import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

import type { HapticStrength } from "./device-prefs";
import { ensureDevicePrefs, getDevicePrefs } from "./local-prefs";

/**
 * The one haptics wrapper. Components call `tapLight`, `tapMedium`, `success`,
 * `warn` or `selection`; none of them touch expo-haptics directly.
 *
 * The Settings → This device choice maps to expo-haptics like this:
 *
 * - Off    nothing is played, including notifications and selection.
 * - Light  `impactAsync(Light)`
 * - Medium `impactAsync(Medium)` (the default)
 * - Strong `impactAsync(Heavy)`
 *
 * Success/warning keep `notificationAsync(Success|Warning)` and toggles keep
 * `selectionAsync()` at every non-off strength: those expo-haptics APIs have no
 * strength argument, so only the tap/impact style follows the setting. Off
 * silences everything.
 */
export type HapticEvent =
  | "tap"
  | "confirm"
  | "success"
  | "warning"
  | "selection";

export type HapticImpact = "light" | "medium" | "heavy";
export type HapticNotification = "success" | "warning";

export interface HapticDecision {
  kind: "none" | "impact" | "notification" | "selection";
  impact?: HapticImpact;
  notification?: HapticNotification;
}

const IMPACT: Record<Exclude<HapticStrength, "off">, HapticImpact> = {
  light: "light",
  medium: "medium",
  strong: "heavy",
};

/** The pure decision: a preference and an interaction in, one haptic out. */
export function hapticFor(
  strength: HapticStrength,
  event: HapticEvent = "tap",
): HapticDecision {
  if (strength === "off") return { kind: "none" };
  if (event === "success") {
    return { kind: "notification", notification: "success" };
  }
  if (event === "warning") {
    return { kind: "notification", notification: "warning" };
  }
  if (event === "selection") return { kind: "selection" };
  return { kind: "impact", impact: IMPACT[strength] };
}

const IMPACT_STYLE: Record<HapticImpact, Haptics.ImpactFeedbackStyle> = {
  light: Haptics.ImpactFeedbackStyle.Light,
  medium: Haptics.ImpactFeedbackStyle.Medium,
  heavy: Haptics.ImpactFeedbackStyle.Heavy,
};

const NOTIFICATION_TYPE: Record<
  HapticNotification,
  Haptics.NotificationFeedbackType
> = {
  success: Haptics.NotificationFeedbackType.Success,
  warning: Haptics.NotificationFeedbackType.Warning,
};

/** Web has no motor; the wrapper stays a no-op there. */
function supported(): boolean {
  return Platform.OS === "ios" || Platform.OS === "android";
}

/**
 * One gesture can reach two call sites (a press and the sheet it opens), and
 * two vibrations in the same frame feel like a glitch rather than feedback.
 * Anything inside this window is the same gesture.
 */
const SAME_GESTURE_MS = 50;
let lastPlayedAt = 0;

function play(decision: HapticDecision): void {
  if (!supported() || decision.kind === "none") return;
  const now = Date.now();
  if (now - lastPlayedAt < SAME_GESTURE_MS) return;
  lastPlayedAt = now;
  switch (decision.kind) {
    case "impact":
      if (!decision.impact) return;
      void Haptics.impactAsync(IMPACT_STYLE[decision.impact]).catch(() => {});
      return;
    case "notification":
      if (!decision.notification) return;
      void Haptics.notificationAsync(
        NOTIFICATION_TYPE[decision.notification],
      ).catch(() => {});
      return;
    case "selection":
      void Haptics.selectionAsync().catch(() => {});
      return;
  }
}

function run(event: HapticEvent): void {
  play(hapticFor(getDevicePrefs().haptics, event));
}

// Load the stored strength now, so the first tap already honours it rather
// than waiting for Settings to open.
void ensureDevicePrefs();

/** A standard tap: buttons, rows, send, reaction, swipe arm, long press. */
export function tapLight(): void {
  run("tap");
}

/** A heavier interaction: keeping the existing call sites distinct. */
export function tapMedium(): void {
  run("confirm");
}

export function success(): void {
  run("success");
}

export function warn(): void {
  run("warning");
}

/** Toggle feedback for switches, checkboxes and segmented choices. */
export function selection(): void {
  run("selection");
}

/**
 * Demonstrate a strength without saving it: the Settings control plays the
 * chosen level as soon as it is picked, even while the stored value is Off.
 */
export function previewHaptic(strength: HapticStrength): void {
  play(hapticFor(strength, "tap"));
}
