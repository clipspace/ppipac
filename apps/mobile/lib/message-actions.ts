import { supports } from "./beta";
import type { BetaMessage, Capabilities } from "./types";

/** Primary (always-expanded) rows of the mobile message action sheet. */
export type PrimaryMessageAction =
  | "retry"
  | "reply"
  | "privateReply"
  | "copy"
  | "edit"
  | "star"
  | "more";

/**
 * Reading order of the primary rows. Edit sits right after Copy so an own
 * editable text message never hides it behind More.
 */
export const PRIMARY_MESSAGE_ACTIONS: readonly PrimaryMessageAction[] = [
  "retry",
  "reply",
  "privateReply",
  "copy",
  "edit",
  "star",
  "more",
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

/**
 * Whether the More/Less toggle has anything left to reveal. Edit is a
 * primary row now, so it no longer counts as overflow.
 */
export function hasOverflowActions(flags: {
  canThread: boolean;
  canReveal: boolean;
  canRemind: boolean;
}): boolean {
  return flags.canThread || flags.canReveal || flags.canRemind;
}

/** Visible primary rows, in display order, from the per-action flags. */
export function primaryMessageActions(
  available: Record<PrimaryMessageAction, boolean>,
): PrimaryMessageAction[] {
  return PRIMARY_MESSAGE_ACTIONS.filter((action) => available[action]);
}
