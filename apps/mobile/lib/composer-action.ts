//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Which single control the round button beside the composer pill carries.
 *
 * WhatsApp's bar has exactly one round action outside the pill: a microphone
 * while the field is empty and a send arrow (or the edit check) once there is
 * something to send. The decision is pure so the whole matrix can be tested
 * without a device: the composer only feeds it the state it already has.
 */

export type ComposerAction = "mic" | "send";

export interface ComposerActionInput {
  /** The field holds text, or the staged tray holds an attachment. */
  hasContent: boolean;
  /** Voice notes are advertised by the server and enabled in settings. */
  canVoice: boolean;
  /** Editing always submits the edit; a take would replace the draft. */
  editing: boolean;
  /** A running take is stopped by the same button, never sent from it. */
  recording?: boolean;
}

/**
 * `send` wins whenever the composer could submit: an edit, a source without
 * voice notes, or a draft worth sending. `mic` appears on an empty field that
 * can record, and stays there for the whole take so a tap stops it. The
 * recording bar keeps its own discard/stop pair either way.
 */
export function composerAction({
  hasContent,
  canVoice,
  editing,
  recording = false,
}: ComposerActionInput): ComposerAction {
  if (editing) return "send";
  if (recording) return "mic";
  if (!canVoice) return "send";
  return hasContent ? "send" : "mic";
}
