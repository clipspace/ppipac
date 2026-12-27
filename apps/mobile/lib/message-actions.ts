import { supports } from "./beta";
import type { BetaMessage, Capabilities } from "./types";

/** Always-expanded rows of the mobile message action sheet. */
export type PrimaryMessageAction =
  | "retry"
  | "reply"
  | "privateReply"
  | "copy"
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
