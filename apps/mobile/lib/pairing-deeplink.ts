/**
 * "Open in WhatsApp", as far as WhatsApp actually allows.
 *
 * WhatsApp documents two entry points: `whatsapp://` (opens the app, chat list)
 * and `https://wa.me/<number>` (opens a chat with that number). There is no URI
 * for Settings → Linked devices, and none at all for the "Link with phone
 * number instead" screen that the code is typed into. So the button is labelled
 * for what it really does — open WhatsApp — and the taps live in the
 * notification (`lib/pairing-notice.ts`), which the user reads on top of that
 * screen.
 *
 * `whatsapp://` is tried first. Android resolves and starts it without any
 * `<queries>` entry (visibility filtering covers lookups, not `startActivity`),
 * so no manifest change is needed; a missing WhatsApp rejects the promise and
 * the next URI is tried. On web the honest equivalent is WhatsApp Web.
 */
import { Linking } from "react-native";

export const WHATSAPP_APP_URI = "whatsapp://";
/** `market://` opens the Play Store page, installed or not. */
export const WHATSAPP_ANDROID_STORE_URI = "market://details?id=com.whatsapp";
/** WhatsApp's App Store id; `itms-apps://` goes straight to the store app. */
export const WHATSAPP_IOS_STORE_URI = "itms-apps://apps.apple.com/app/id310633997";
export const WHATSAPP_WEB_URI = "https://web.whatsapp.com";
export const WHATSAPP_DOWNLOAD_URI = "https://www.whatsapp.com/download";

/** What the tap actually did, so the screen can say something honest. */
export type WhatsAppOpenResult = "app" | "store" | "web" | "failed";

interface Attempt {
  uri: string;
  result: WhatsAppOpenResult;
}

/**
 * In order: the app, then where to get the app. Web has no WhatsApp of its own,
 * so the web build opens WhatsApp Web (the QR flow) instead of pretending.
 */
export function whatsAppOpenAttempts(platform: string): Attempt[] {
  if (platform === "android") {
    return [
      { uri: WHATSAPP_APP_URI, result: "app" },
      { uri: WHATSAPP_ANDROID_STORE_URI, result: "store" },
      { uri: WHATSAPP_DOWNLOAD_URI, result: "web" },
    ];
  }
  if (platform === "ios") {
    return [
      { uri: WHATSAPP_APP_URI, result: "app" },
      { uri: WHATSAPP_IOS_STORE_URI, result: "store" },
      { uri: WHATSAPP_DOWNLOAD_URI, result: "web" },
    ];
  }
  return [{ uri: WHATSAPP_WEB_URI, result: "web" }];
}

export async function openWhatsApp(platform: string): Promise<WhatsAppOpenResult> {
  for (const attempt of whatsAppOpenAttempts(platform)) {
    try {
      await Linking.openURL(attempt.uri);
      return attempt.result;
    } catch {
      // No handler for this URI; try the next one.
    }
  }
  return "failed";
}
