/**
 * Presentation rules for the poll composer.
 *
 * Kept out of the component so the native/local decision can be tested without
 * a React renderer, and so the sheet shows exactly what the server will do.
 */

import { sourceLabel } from "./beta";
import { translateCurrent } from "./i18n/locales";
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
   * So the audience control is real everywhere. WhatsApp and Matrix native
   * polls have no expiry field on the wire, so that control stays hidden
   * there (local polls on those sources still expire normally).
   */
  const showExpiryOptions = !(
    native && (source === "whatsapp" || source === "matrix")
  );
  return {
    native,
    showAudienceOptions: true,
    showExpiryOptions,
    defaultAnonymous: false,
    subtitle: translateCurrent(
      native ? "poll.subtitleNative" : "poll.subtitleLocal",
      { source: sourceLabel(source) },
    ),
    note: translateCurrent(native ? "poll.noteNative" : "poll.noteLocal"),
  };
}
