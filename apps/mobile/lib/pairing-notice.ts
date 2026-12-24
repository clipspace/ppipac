/**
 * The heads-up notice for phone-number pairing.
 *
 * The hard part of linking is not the code, it is *holding* it: the code has
 * to be typed into WhatsApp's "Link with phone number instead" screen, which
 * means WhatsApp is in the foreground and ppipac is not. So the code goes into
 * a system notification, which stays in the shade on top of WhatsApp.
 *
 * Layout of the notice matters more than its prose:
 *  - the title says what to finish, and nothing else (Android truncates it);
 *  - the body starts with `Your code: …`, so the collapsed heads-up already
 *    shows the code without expanding anything;
 *  - the numbered taps follow, one per line, so the expanded view is a list;
 *  - the code never appears in the title and is never logged.
 *
 * The top half of this module is pure (platform in, text out) and is what the
 * tests pin. The bottom half talks to `expo-notifications` and loads it lazily,
 * the same way `clipboard-image.ts` does, so importing the pure half never
 * drags a device module into a test run.
 */
import { formatPairingCode } from "./pairing";
import { m3Colors } from "./m3";
import { translate, translateCurrent } from "./i18n/locales";

export type PairingPlatform = "android" | "ios" | "web";

/** Stable: posting again with this id replaces the notice instead of stacking. */
export const PAIRING_NOTICE_ID = "ppipac.pairing-code";

/** Short wording; the code stays out of it because Android truncates it. */
export const PAIRING_NOTICE_TITLE = translate("en", "pairing.noticeTitle");

/** Its own channel so this never inherits the message channel's `blub` sound. */
export const PAIRING_NOTIFICATION_CHANNEL = "pairing";

export type PairingNoticePermission = "granted" | "denied" | "undetermined";

/** `Platform.OS` is a plain string in RN; keep the mapping testable. */
export function pairingPlatform(os: string): PairingPlatform {
  if (os === "android") return "android";
  if (os === "ios") return "ios";
  return "web";
}

/**
 * The taps, in order, as they are on the phone today. Android and iOS reach
 * "Linked devices" from different places; the rest of the path is identical.
 */
export function pairingSteps(platform: PairingPlatform): string[] {
  if (platform === "android") {
    return [
      translateCurrent("pairing.stepOpen"),
      translateCurrent("pairing.stepAndroidLinked"),
      translateCurrent("pairing.stepLinkDevice"),
      translateCurrent("pairing.stepPhoneInstead"),
      translateCurrent("pairing.stepTypeCode"),
    ];
  }
  if (platform === "ios") {
    return [
      translateCurrent("pairing.stepOpen"),
      translateCurrent("pairing.stepIosLinked"),
      translateCurrent("pairing.stepLinkDevice"),
      translateCurrent("pairing.stepPhoneInstead"),
      translateCurrent("pairing.stepTypeCode"),
    ];
  }
  // The web build has no WhatsApp of its own: the code is typed on the phone.
  return [
    translateCurrent("pairing.stepOpenWeb"),
    translateCurrent("pairing.stepIosLinked"),
    translateCurrent("pairing.stepLinkDevice"),
    translateCurrent("pairing.stepPhoneInstead"),
    translateCurrent("pairing.stepTypeCode"),
  ];
}

/** The one line the collapsed heads-up shows, matching WhatsApp's dash. */
export function pairingCodeLine(code: string): string {
  return translateCurrent("pairing.codeLine", {
    code: formatPairingCode(code.trim().toUpperCase()),
  });
}

export function pairingStepsBody(platform: PairingPlatform): string {
  return pairingSteps(platform)
    .map((step, index) => `${index + 1}. ${step}`)
    .join("\n");
}

export interface PairingNoticeContent {
  id: string;
  title: string;
  /** Code line first, then the numbered taps. */
  body: string;
  /** The raw code, for change detection. Never logged. */
  code: string;
  /** `ABCD-EFGH`, the shape WhatsApp shows. */
  shownCode: string;
  /** `Your code: ABCD-EFGH`. */
  codeLine: string;
}

/** `null` when there is nothing worth putting in the shade. */
export function pairingNoticeContent(input: {
  code: string;
  platform: PairingPlatform;
}): PairingNoticeContent | null {
  const code = input.code.trim().toUpperCase();
  // WhatsApp codes are 8 characters; half a code is not worth a notification.
  if (code.length < 8) return null;
  const codeLine = pairingCodeLine(code);
  return {
    id: PAIRING_NOTICE_ID,
    title: translateCurrent("pairing.noticeTitle"),
    body: `${codeLine}\n\n${pairingStepsBody(input.platform)}`,
    code,
    shownCode: formatPairingCode(code),
    codeLine,
  };
}

export interface PairingNoticeInput {
  /** The live code, or `null` when there is none (or it already died). */
  code: string | null;
  platform: PairingPlatform;
  /** Read, never requested: the unlock flow already asked. */
  permission: PairingNoticePermission;
  connected: boolean;
}

/**
 * Can a notice exist at all? A code, a platform with notifications, the
 * permission the user already granted, and no linked account yet.
 */
export function shouldPostPairingNotice(input: PairingNoticeInput): boolean {
  if (input.connected) return false;
  if (input.platform === "web") return false;
  if (input.permission !== "granted") return false;
  if (input.code === null || input.code.trim() === "") return false;
  return true;
}

export interface PairingNoticeState extends PairingNoticeInput {
  /** The code the shade is currently showing, from the last successful post. */
  shownCode: string | null;
}

/**
 * Which code the shade should hold right now.
 *
 * A refresh clears the code before asking WhatsApp for the next one, so a
 * literal reading would hide the notice for that gap — it would blink, and
 * Android would re-alert each time. While a request is in flight the previous
 * code stays up; the replacement replaces it a moment later.
 */
export function pairingNoticeCode(input: {
  liveCode: string | null;
  requesting: boolean;
  shownCode: string | null;
}): string | null {
  if (input.liveCode !== null) return input.liveCode;
  return input.requesting ? input.shownCode : null;
}

export type PairingNoticeEffect =
  | { kind: "none" }
  | { kind: "post"; content: PairingNoticeContent }
  | { kind: "dismiss" };

/**
 * What to do right now. Idempotent by design: the screen can call this on every
 * status and code change without stacking notices or re-posting the same code
 * (a refreshed code posts again under the same id, so it replaces in place).
 */
export function pairingNoticeEffect(state: PairingNoticeState): PairingNoticeEffect {
  if (!shouldPostPairingNotice(state)) {
    // Nothing to show, but something may still be sitting in the shade.
    return state.shownCode === null ? { kind: "none" } : { kind: "dismiss" };
  }
  const content = pairingNoticeContent({
    code: state.code as string,
    platform: state.platform,
  });
  if (content === null) return { kind: "none" };
  if (content.code === state.shownCode) return { kind: "none" };
  return { kind: "post", content };
}

/* -------------------------------------------------------------------------
 * Native half. Lazy imports only: the tests import the file, not the phone.
 * ---------------------------------------------------------------------- */

/** Never prompts — `registerPushToken()` already asked when the app unlocked. */
export async function readPairingNoticePermission(): Promise<PairingNoticePermission> {
  try {
    const Notifications = await import("expo-notifications");
    const { status } = await Notifications.getPermissionsAsync();
    if (status === "granted") return "granted";
    if (status === "denied") return "denied";
    return "undetermined";
  } catch {
    // Web, or a build without the module: degrade to the on-screen steps.
    return "undetermined";
  }
}

/**
 * Post or replace the notice. The identifier is constant, so Android reuses
 * the same slot: a refreshed code updates the existing notification.
 *
 * `sticky` stays off on purpose: an ongoing notification survives a crash with
 * no way to swipe it away. The screen dismisses it on success, on cancel and on
 * unmount instead.
 */
export async function postPairingNotice(
  content: PairingNoticeContent,
): Promise<boolean> {
  try {
    const Notifications = await import("expo-notifications");
    const { Platform } = await import("react-native");

    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync(
        PAIRING_NOTIFICATION_CHANNEL,
        {
          name: translateCurrent("pairing.channelName"),
          importance: Notifications.AndroidImportance.HIGH,
          // Heads-up matters here, sound and buzz do not: this is read while
          // WhatsApp is in the foreground, and a refresh replaces it silently.
          sound: null,
          showBadge: false,
        },
      );
    }

    await Notifications.scheduleNotificationAsync({
      identifier: content.id,
      content: {
        title: content.title,
        body: content.body,
        // No `chat_id`: the global handler shows it (it is not the open chat).
        data: { pairing: true },
        sound: false,
        autoDismiss: true,
        // No `threadIdentifier`: on Android that posts a group summary too, which
        // would show as a second notification. The stable identifier already
        // replaces the notice in place.
        ...(Platform.OS === "android"
          ? { priority: "high", color: m3Colors.light.primary }
          : {}),
      },
      // Android needs the channel to be the one created above (a bare `null`
      // would fall back to a low-importance default and never go heads-up).
      trigger:
        Platform.OS === "android"
          ? { channelId: PAIRING_NOTIFICATION_CHANNEL }
          : null,
    });
    return true;
  } catch {
    // No permission at the OS level, notifications off, or web: the screen
    // still shows the code and the steps.
    return false;
  }
}

/** Remove the notice. Safe when there is nothing posted. */
export async function dismissPairingNotice(): Promise<void> {
  try {
    const Notifications = await import("expo-notifications");
    await Notifications.dismissNotificationAsync(PAIRING_NOTICE_ID);
  } catch {
    // Nothing to dismiss, or no notification module in this build.
  }
}
