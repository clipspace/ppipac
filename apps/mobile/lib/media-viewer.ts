/**
 * Pure decisions for the full-screen media viewer.
 *
 * Photos and videos share one modal, one backdrop and one swipe-down dismiss;
 * these helpers decide which surface it hosts, whether the chrome auto-hides,
 * and that video stays pinch-free. The close thresholds themselves live in
 * `lib/swipe-dismiss.ts` and are shared with the photo gesture unchanged.
 */

export type ViewerSurface = "photo" | "video";

/**
 * The surface a bubble opens full-screen, or `null` while a video is still
 * downloading. Audio and documents never use the media viewer.
 */
export function viewerSurfaceFor(
  mediaKind: string | null | undefined,
  videoUri: string | null,
): ViewerSurface | null {
  if (mediaKind === "video") return videoUri ? "video" : null;
  if (mediaKind === "image" || mediaKind === "sticker") return "photo";
  return null;
}

/**
 * Photos auto-hide their chrome after a beat. Video follows while playing, but
 * a paused or finished clip keeps the controls reachable; a screen reader
 * never auto-hides anything.
 */
export function viewerChromeShouldAutoHide(options: {
  isVideo: boolean;
  videoPlaying: boolean;
  screenReader: boolean;
}): boolean {
  if (options.screenReader) return false;
  if (options.isVideo && !options.videoPlaying) return false;
  return true;
}

/** Pinch/double-tap zoom belongs to photos; video keeps its pinch disabled. */
export function viewerPinchEnabled(
  isVideo: boolean,
  pinchZoomPref: boolean,
): boolean {
  return !isVideo && pinchZoomPref;
}
