import { supports } from "./beta";
import type { BetaMessage, Capabilities } from "./types";

/** Always-expanded rows of the mobile message action sheet. */
export type PrimaryMessageAction =
  | "retry"
  | "reply"
  | "privateReply"
  | "copy"
  | "share"
  | "edit"
  | "star"
  | "pin"
  | "thread"
  | "remind"
  | "reveal";

/**
 * Reading order of the action rows. Every row is shown directly, so Edit sits
 * right after Copy and thread/remind/reveal follow Save.
 */
export const PRIMARY_MESSAGE_ACTIONS: readonly PrimaryMessageAction[] = [
  "retry",
  "reply",
  "privateReply",
  "copy",
  "share",
  "edit",
  "star",
  "pin",
  "thread",
  "remind",
  "reveal",
];

type EditTarget = Pick<BetaMessage, "direction" | "kind" | "text" | "deleted">;

/** Whether this message can be edited by the current user. */
export function canEditMessage(
  capabilities: Capabilities | null | undefined,
  message: EditTarget,
): boolean {
  return (
    supports(capabilities, "edits") &&
    message.direction === "outgoing" &&
    message.kind === "text" &&
    Boolean(message.text) &&
    !message.deleted
  );
}

/** Visible action rows, in display order, from the per-action flags. */
export function primaryMessageActions(
  available: Record<PrimaryMessageAction, boolean>,
): PrimaryMessageAction[] {
  return PRIMARY_MESSAGE_ACTIONS.filter((action) => available[action]);
}

type ShareTarget = Pick<
  BetaMessage,
  | "direction"
  | "kind"
  | "text"
  | "deleted"
  | "media"
  | "poll"
  | "view_once"
  | "viewed_at"
  | "transcript"
>;

/**
 * Whether the actions sheet should offer Share for this message. A plain
 * tombstone has nothing to share; an unopened view-once item must not be
 * exported before its one view is spent. Text, media, polls and transcripts
 * are all shareable once their content is reachable.
 */
export function canShareMessage(
  message: ShareTarget,
  options: { hasHandler?: boolean } = {},
): boolean {
  if (options.hasHandler === false) return false;
  if (message.kind === "system") return false;
  const hasContent = Boolean(
    message.text || message.media || message.poll || message.transcript,
  );
  if (!hasContent) return false;
  if (message.deleted && !message.text && !message.media && !message.poll) {
    return false;
  }
  const viewOnce = Boolean(message.view_once || message.media?.view_once);
  const viewed = Boolean(message.viewed_at || message.media?.viewed_at);
  if (viewOnce && !viewed) return false;
  return true;
}
