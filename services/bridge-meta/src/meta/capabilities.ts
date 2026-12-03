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
};

/**
 * Instagram Messaging for professional accounts linked to a Facebook Page.
 * Personal Instagram DMs are not exposed by the official API.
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
};
