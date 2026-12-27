/**
 * Detect a composer submit whose content is already represented by a failed or
 * in-flight outgoing row. The chat handler uses this to focus the original
 * bubble and return instead of inserting a second optimistic row with a fresh
 * idempotency key.
 */

import { mediaGroupInfo } from "./media-group";
import type { BetaMessage, BetaMessageCreate } from "./types";

export type DuplicateSendReason = "client_id" | "media";

export interface DuplicateSendMatch {
  message: BetaMessage;
  reason: DuplicateSendReason;
}

function trimmedText(value: string | null | undefined): string {
  return (value ?? "").trim();
}

function clientIdOf(message: Pick<BetaMessage, "client_id">): string | null {
  const value = message.client_id;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function mediaIdOf(message: BetaMessage): string | null {
  const value = message.pending_media_id ?? message.media?.id ?? null;
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

export function findDuplicateOutgoingSend(
  messages: readonly BetaMessage[],
  body: Pick<BetaMessageCreate, "client_id" | "text" | "media_ids">,
): DuplicateSendMatch | null {
  const clientId =
    typeof body.client_id === "string" ? body.client_id.trim() : "";
  if (clientId.length > 0) {
    for (const message of messages) {
      if (message.direction !== "outgoing") continue;
      if (clientIdOf(message) === clientId) {
        return { message, reason: "client_id" };
      }
    }
  }
  const mediaId = body.media_ids?.[0] ?? null;
  if (!mediaId) return null;
  const caption = trimmedText(body.text);
  for (const message of messages) {
    if (message.direction !== "outgoing") continue;
    if (mediaIdOf(message) !== mediaId) continue;
    if (message.status !== "failed" && message.status !== "pending") continue;
    if (trimmedText(message.text) !== caption) continue;
    return { message, reason: "media" };
  }
  // Instagram's split media+caption send can leave the media row sent and
  // only the linked caption failed; restaging the same photo + caption must
  // focus that caption row instead of starting a third message.
  for (const message of messages) {
    if (message.direction !== "outgoing" || message.status !== "failed") {
      continue;
    }
    if (trimmedText(message.text) !== caption) continue;
    const info = mediaGroupInfo(message);
    if (info?.role !== "caption") continue;
    const media = messages.find((candidate) => {
      const candidateInfo = mediaGroupInfo(candidate);
      return (
        candidateInfo?.role === "media" &&
        candidateInfo.groupId === info.groupId &&
        mediaIdOf(candidate) === mediaId
      );
    });
    if (media) return { message, reason: "media" };
  }
  return null;
}
