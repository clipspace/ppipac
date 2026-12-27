import type { Capabilities } from "../types.js";

/**
 * Facebook Messenger Pages.
 *
 * Deletes are implemented through Meta's unsend endpoint where the app/API
 * version allows it; the UI should still treat deletion as partial.
 */
export const FACEBOOK_CAPABILITIES: Capabilities = {
  text: true,
  media: true,
  attachments: true,
  reactions: true,
  replies: true,
  threads: false,
  edits: false,
  deletes: true,
  native_polls: false,
  native_poll_create: false,
  local_polls: true,
  media_captions: true,
  read_receipts: true,
  typing: true,
  presence: false,
  voice: true,
  stickers: false,
  mentions: false,
  private_reply: false,
};

/**
 * Instagram DMs through the private mobile API (a user session, like Beeper).
 *
 * The private API exposes text, media, voice notes, reactions, quote replies,
 * deletes, read state, and per-chat mute/unmute (no mentions-only mode or
 * duration), and can read/vote in Instagram DM polls. Creating a
 * native poll is not supported yet; local polls are not sent either (they
 * would be a plain text card). Photos/videos cannot carry a caption in the
 * same API call, so the server splits a media+caption send into two linked
 * messages.
 */
export const INSTAGRAM_USER_CAPABILITIES: Capabilities = {
  text: true,
  media: true,
  attachments: true,
  reactions: true,
  replies: true,
  threads: false,
  edits: false,
  deletes: true,
  native_polls: true,
  native_poll_create: false,
  local_polls: false,
  media_captions: false,
  read_receipts: true,
  typing: false,
  presence: false,
  voice: true,
  stickers: false,
  mentions: false,
  private_reply: false,
};

/**
 * Instagram Messaging for professional accounts linked to a Facebook Page.
 * Personal Instagram DMs are not exposed by the official API; see
 * `INSTAGRAM_USER_CAPABILITIES` for the user-session path.
 */
export const INSTAGRAM_CAPABILITIES: Capabilities = {
  text: true,
  media: true,
  attachments: true,
  reactions: true,
  replies: true,
  threads: false,
  edits: false,
  deletes: true,
  native_polls: false,
  native_poll_create: false,
  local_polls: true,
  media_captions: true,
  read_receipts: true,
  typing: true,
  presence: false,
  voice: true,
  stickers: false,
  mentions: false,
  private_reply: false,
};
