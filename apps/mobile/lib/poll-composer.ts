/**
 * Presentation rules for the poll composer.
 *
 * Kept out of the component so the native/local decision can be tested without
 * a React renderer, and so the sheet shows exactly what the server will do.
 */

import { sourceLabel } from "./beta";
import type { ChatSource } from "./types";

export interface PollComposerView {
  /** The poll is created on the network by the bridge. */
  native: boolean;
  /** The audience choice is carried on the wire for every source now. */
  showAudienceOptions: boolean;
  /** False when the wire cannot carry the expiry choice (WhatsApp). */
  showExpiryOptions: boolean;
  /** New polls default to public votes, matching WhatsApp/Beeper. */
  defaultAnonymous: false;
  subtitle: string;
  note: string;
}

export function pollComposerPresentation(
  nativePolls: boolean,
  source: ChatSource,
): PollComposerView {
  const native = Boolean(nativePolls);
  /*
   * WhatsApp's wire default is a public poll (hideParticipantName unset); the
   * bridge only hides voters when the caller explicitly asks for anonymous.
   * So the audience control is real everywhere. WhatsApp still has no expiry
   * field on the message, so that control stays hidden there.
   */
  const showExpiryOptions = !(native && source === "whatsapp");
  return {
    native,
    showAudienceOptions: true,
    showExpiryOptions,
    defaultAnonymous: false,
    subtitle: `${native ? "Native poll on " : "Local ppipac poll on "}${sourceLabel(source)}`,
    note: native
      ? "The poll is created on the network. Votes happen there; a bot cannot vote on your behalf."
      : "Votes are stored in ppipac. The bridge posts a readable summary to the chat, and results stay editable here.",
  };
}
