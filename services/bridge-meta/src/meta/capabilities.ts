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
  local_polls: true,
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
 * deletes and read state, but not message edits, native polls or a typing
 * indicator. Local ppipac polls are not sent either: a DM poll cannot be voted
 * on through the private API, so the UI should not offer one.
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
  native_polls: false,
  local_polls: false,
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
  local_polls: true,
  read_receipts: true,
  typing: true,
  presence: false,
  voice: true,
  stickers: false,
  mentions: false,
  private_reply: false,
};
