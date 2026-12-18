/**
 * What the media bubble should draw.
 *
 * View-once media is strictly closed before the tap: no bytes and no
 * thumbnail are fetched or drawn until the user commits. That sends the
 * full file through the one `open=1` request, which records the view on the
 * server. After that the bubble turns into the consumed placeholder — unless
 * the user asked the server to keep opened view-once media, in which case it
 * stays viewable as the archived copy (fetched with `reveal=1`).
 *
 * Pure on purpose: the decision is testable without a renderer, and the
 * component never gets to invent its own branch for a state that should stay
 * shut.
 */

export type MediaPreview = "blurred" | "normal" | "consumed" | "placeholder";

/**
 * What `mediaPreview` should be told about thumbnails.
 *
 * The server only derives thumbnails for photos and video posters, so a sticker
 * always reports `thumbnail_available: false` — by design, because a JPEG
 * thumbnail would flatten its transparency. Its own webp is the preview, and
 * without this a perfectly readable sticker counted as "nothing to preview"
 * and fell through to the file card.
 *
 * View-once stays strict: nothing but a real thumbnail may be drawn before the
 * tap spends the view.
 */
export function previewThumbnailAvailable(
  media: { kind: string; thumbnail_available: boolean },
  viewOnce: boolean,
): boolean {
  if (media.thumbnail_available) return true;
  return media.kind === "sticker" && !viewOnce;
}

export interface MediaPreviewInput {
  /** The message is a view-once message. */
  viewOnce: boolean;
  /** The server already recorded the view (`message.viewed_at`). */
  viewed: boolean;
  /** This session already spent the view, before the broadcast lands. */
  opened: boolean;
  /** The archived copy was explicitly revealed. */
  revealed: boolean;
  /** `prefs.archive.keep_view_once`: opened media stays on the server. */
  keepViewOnce: boolean;
  /** The server reports a generated thumbnail (photo, video poster). */
  thumbnailAvailable: boolean;
}

/**
 * `blurred`     — unopened view-once with a thumbnail: show it blurred.
 * `normal`      — the ordinary inline preview (and its full-screen viewer).
 * `consumed`    — the view is spent and nothing was kept: placeholder only.
 * `placeholder` — nothing to preview (no thumbnail): the caller's own card.
 */
export function mediaPreview(input: MediaPreviewInput): MediaPreview {
  if (!input.viewOnce) {
    return input.thumbnailAvailable ? "normal" : "placeholder";
  }
  if (input.revealed) {
    // The owner revealed the archived copy; that is an explicit decision.
    return input.thumbnailAvailable ? "normal" : "placeholder";
  }
  if (!input.viewed && !input.opened) {
    // Not a single pixel before the tap: no thumbnail, no placeholder image.
    return "placeholder";
  }
  if (input.keepViewOnce) {
    return input.thumbnailAvailable ? "normal" : "placeholder";
  }
  return "consumed";
}

/**
 * True while the bubble may show a blurred preview. Never true: view-once
 * media stays as a text placeholder until the tap spends the view.
 */
export function shouldBlurPreview(input: MediaPreviewInput): boolean {
  return mediaPreview(input) === "blurred";
}

/**
 * True when a request for the media has to carry `reveal=1`: the archived copy
 * is reachable because the owner keeps opened view-once media, or because they
 * already revealed it. Without either, the server answers 410.
 */
export function needsReveal(input: {
  viewOnce: boolean;
  viewed: boolean;
  opened: boolean;
  revealed: boolean;
  keepViewOnce: boolean;
}): boolean {
  if (input.revealed) return true;
  // Only after the server has recorded the view: `opened` is the local
  // "fetch succeeded" state, so it must not turn the very first request into
  // a reveal that would bypass the consume gate.
  return input.viewOnce && input.keepViewOnce && input.viewed;
}
