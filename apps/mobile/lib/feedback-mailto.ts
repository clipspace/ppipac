/**
 * Settings → Feedback: the pure half of the "send feedback" sheet.
 *
 * Kept free of React Native and Expo imports so the mailto URI, the plain
 * clipboard text and the empty-message rule can be tested directly. Nothing
 * here sends mail; the sheet hands the URI or text to the system.
 */

export const FEEDBACK_EMAIL = "jachym@solta.tech";

export const NO_MAIL_APP_MESSAGE =
  "No mail app found — copy the message and send it to jachym@solta.tech.";

export interface FeedbackMailtoInput {
  message: string;
  version: string;
  build: number;
  platform: string;
}

function cleanVersion(version: string): string {
  return version.trim() || "0.1.0";
}

/** A message needs at least one non-whitespace character. */
export function isFeedbackMessageReady(message: string): boolean {
  return message.trim().length > 0;
}

/**
 * "ppipac 0.6.26 (55) · Android 14" — the line appended below the message so a
 * report always says which build and platform it came from.
 */
export function feedbackContextLine({
  version,
  build,
  platform,
}: Omit<FeedbackMailtoInput, "message">): string {
  const app =
    build > 0
      ? `ppipac ${cleanVersion(version)} (${build})`
      : `ppipac ${cleanVersion(version)}`;
  const cleanPlatform = platform.trim();
  return cleanPlatform ? `${app} · ${cleanPlatform}` : app;
}

/** "ppipac feedback — v0.6.26 (55)" */
export function feedbackSubject({
  version,
  build,
}: Pick<FeedbackMailtoInput, "version" | "build">): string {
  const suffix = build > 0 ? ` (${build})` : "";
  return `ppipac feedback — v${cleanVersion(version)}${suffix}`;
}

/** The mail body: the typed message, a rule, then the app/platform context. */
export function feedbackText(input: FeedbackMailtoInput): string {
  const message = input.message.trim();
  const context = feedbackContextLine(input);
  return message ? `${message}\n\n---\n${context}` : context;
}

/**
 * The text put on the clipboard: the same body plus the recipient address, so
 * it can be pasted into any mail app when the URI route is unavailable.
 */
export function feedbackClipboardText(input: FeedbackMailtoInput): string {
  return `${feedbackText(input)}\n\nTo: ${FEEDBACK_EMAIL}`;
}

/**
 * The `mailto:` URI, or `null` when the message is empty/whitespace only.
 * Every parameter is encoded with `encodeURIComponent` so spaces stay `%20`
 * (not `+`, which some mail clients show literally), newlines survive as
 * `%0A`, and Czech diacritics and emoji become UTF-8 percent bytes.
 */
export function buildFeedbackMailto(input: FeedbackMailtoInput): string | null {
  if (!isFeedbackMessageReady(input.message)) return null;
  const subject = encodeURIComponent(feedbackSubject(input));
  const body = encodeURIComponent(feedbackText(input));
  return `mailto:${FEEDBACK_EMAIL}?subject=${subject}&body=${body}`;
}

/** Human platform label from React Native's Platform values. */
export function feedbackPlatformLabel(input: {
  os: string;
  version?: string | number;
  release?: string;
}): string {
  if (input.os === "android") {
    return input.release
      ? `Android ${input.release}`
      : input.version !== undefined
        ? `Android API ${input.version}`
        : "Android";
  }
  if (input.os === "ios") {
    return input.version !== undefined ? `iOS ${input.version}` : "iOS";
  }
  if (input.os === "web") return "Web";
  return input.os;
}
