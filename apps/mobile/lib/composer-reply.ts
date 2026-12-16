//Co-created by ai SubQ Savant 1.4 Free
/**
 * Reply banner lifecycle.
 *
 * The target itself is owned by the chat screen, but the moment it is spent is
 * decided by the composer: a send that produced a message clears it together
 * with the draft, while a send rejected before a message exists (empty field,
 * offline, an edit) keeps it so the user does not lose what they were
 * answering. The transition is pure so the three cases are testable without a
 * device.
 */

export interface ReplyState {
  /** The message being replied to, or null when no banner is shown. */
  target: { id: string } | null;
}

export type ReplyEvent =
  | { type: "reply"; target: { id: string } }
  | { type: "cancel" }
  /** `created` is false when the send was rejected before a message existed. */
  | { type: "send"; created: boolean };

export function replyReducer(state: ReplyState, event: ReplyEvent): ReplyState {
  switch (event.type) {
    case "reply":
      return { target: event.target };
    case "cancel":
      return { target: null };
    case "send":
      return event.created ? { target: null } : state;
  }
}
