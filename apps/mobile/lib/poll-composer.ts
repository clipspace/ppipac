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
  /** False when the wire cannot carry the anonymous/expiry choice. */
  showAudienceOptions: boolean;
  subtitle: string;
  note: string;
}

export function pollComposerPresentation(
  nativePolls: boolean,
  source: ChatSource,
): PollComposerView {
  const native = Boolean(nativePolls);
  /*
   * A WhatsApp native poll is always anonymous and has no expiry on the wire;
   * the bridge forces one and drops the other. Hide the controls instead of
   * offering settings that silently do nothing. Local polls keep them.
   */
  const hidesAudience = native && source === "whatsapp";
  return {
    native,
    showAudienceOptions: !hidesAudience,
    subtitle: `${native ? "Native poll on " : "Local ppipac poll on "}${sourceLabel(source)}`,
    note: native
      ? hidesAudience
        ? "The poll is created on WhatsApp. It is always anonymous and has no expiry; a bot cannot vote on your behalf."
        : "The poll is created on the network. Votes happen there; a bot cannot vote on your behalf."
      : "Votes are stored in ppipac. The bridge posts a readable summary to the chat, and results stay editable here.",
  };
}
