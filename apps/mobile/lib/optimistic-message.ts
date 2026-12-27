/**
 * Optimistic message fields that the contract request cannot carry directly.
 *
 * `BetaMessageCreate` names media by id only; the server derives the message
 * kind from the stored MediaRef. Before the server's row arrives, the chat
 * screen still needs the kind to draw the right placeholder (a video must not
 * flash as a photo). The composer hands this hint to the send callback.
 */

import type { MediaKind } from "@ppipac/contracts";

import type { BetaMessage, BetaMessageCreate } from "./types";

export interface OptimisticMediaHint {
  /** Staged asset/media kind; "voice" is accepted for a recorded voice note. */
  kind: MediaKind | "voice";
  /** True for a push-to-talk recording even though MediaKind says audio. */
  voiceNote?: boolean;
}

/** The message kind an optimistic outgoing row should render as. */
export function optimisticMessageKind(
  body: Pick<BetaMessageCreate, "media_ids">,
  media?: OptimisticMediaHint | null,
): BetaMessage["kind"] {
  if ((!body.media_ids || body.media_ids.length === 0) && !media) return "text";
  if (!media) return "image";
  if (media.kind === "voice") return "voice";
  if (media.kind === "audio" && media.voiceNote) return "voice";
  return media.kind;
}
