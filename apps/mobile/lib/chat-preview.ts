import { callMessageInfo } from "./call-message";
import type { BetaMessage } from "./types";

/**
 * The small marks the inbox preview can carry before its text.
 *
 * `chatPreview()` returns a sentence; the row used to draw that sentence with
 * no hint of what the message *was*. WhatsApp prefixes a photo with a camera
 * and a poll with a bar; every client draws a tick for your own last message.
 * Keeping the decision here (instead of inside the row) makes it testable
 * without a renderer.
 */
export type PreviewGlyph =
  | "image"
  | "video"
  | "audio"
  | "document"
  | "sticker"
  | "poll"
  | "phone"
  | null;

/** `sent` draws one check; `delivered` and `read` draw the double check. */
export type PreviewReceipt = "sent" | "delivered" | "read" | null;

export interface PreviewSemantics {
  glyph: PreviewGlyph;
  receipt: PreviewReceipt;
}

const MEDIA_GLYPHS: Record<string, Exclude<PreviewGlyph, null>> = {
  image: "image",
  video: "video",
  audio: "audio",
  document: "document",
  sticker: "sticker",
};

export function previewSemantics(
  message: BetaMessage | null | undefined,
): PreviewSemantics {
  if (!message || message.kind === "system") {
    return { glyph: null, receipt: null };
  }
  const glyph: PreviewGlyph =
    message.kind === "call"
      ? callMessageInfo(message).isVideo
        ? "video"
        : "phone"
      : message.poll
        ? "poll"
        : message.media
          ? (MEDIA_GLYPHS[message.media.kind] ?? null)
          : null;
  let receipt: PreviewReceipt = null;
  if (message.direction === "outgoing") {
    if (message.status === "read") receipt = "read";
    else if (message.status === "delivered") receipt = "delivered";
    else if (message.status === "sent") receipt = "sent";
  }
  return { glyph, receipt };
}
