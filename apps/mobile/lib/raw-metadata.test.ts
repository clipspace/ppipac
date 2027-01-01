import { describe, expect, it } from "vitest";

import { RAW_METADATA_KEYS, trimRawMetadata } from "./raw-metadata";

describe("trimRawMetadata", () => {
  it("keeps every listed key and drops nothing it carries", () => {
    const raw = {
      transcript: "hello",
      ephemeral: true,
      expires_at: "2026-12-20T10:00:00.000Z",
      disappearing: false,
      media_group_id: "g1",
      media_group_role: "caption",
      caption_of: "m1",
      send_error: { code: "bridge_unavailable" },
      sms_error: "gateway_offline",
      forwarded_from: "m0",
      mention_jids: ["123@s.whatsapp.net"],
      media_unavailable_reason: "history_skipped",
      media_unavailable_size: 1024,
      mention_all: true,
      call_id: "CALL-1",
      status: "missed",
      is_video: true,
      is_group: false,
      caller_phone_number: "+15550001111",
      instagram_post_url: "https://www.instagram.com/p/AbCdEf/",
      instagram_shortcode: "AbCdEf",
      quoted_snapshot: {
        sender_name: "Ada",
        text_snippet: "earlier",
        kind: "text",
      },
      reply_to_remote_id: "wa-remote-1",
      private_reply: true,
      source_chat_id: "group-1",
      source_chat_title: "Friends",
      source_sender_name: "Ada",
      source_sender_id: "420776123456@s.whatsapp.net",
      source_message_id: "group-msg-1",
      source_remote_id: "wa-remote-1",
      source_kind: "image",
      source_text_snapshot: "look",
      source_media_kind: "image",
      source_view_once: false,
      source_deleted: false,
      activity_type: "member_joined",
      activity_id: "act-1",
      activity_actor_ids: ["ig-1"],
      activity_actor_names: ["Alice"],
      activity_target_ids: ["ig-2"],
      activity_target_names: ["Bob"],
      actor_name: "Alice",
      target_name: "Bob",
    };
    expect(trimRawMetadata(raw)).toEqual(raw);
    expect(Object.keys(trimRawMetadata(raw) ?? {}).sort()).toEqual(
      [...RAW_METADATA_KEYS].sort(),
    );
  });

  it("drops provider payload fields the app never reads", () => {
    const trimmed = trimRawMetadata({
      source: "mock",
      guild_id: "123",
      team: "T01",
      encrypted: false,
      update_kind: "telegram",
      huge_blob: "x".repeat(10_000),
      transcript: "kept",
    });
    expect(trimmed).toEqual({ transcript: "kept" });
  });

  it("returns null for missing, empty or non-object metadata", () => {
    expect(trimRawMetadata(null)).toBeNull();
    expect(trimRawMetadata(undefined)).toBeNull();
    expect(trimRawMetadata("text")).toBeNull();
    expect(trimRawMetadata([1, 2])).toBeNull();
    expect(trimRawMetadata({ only_unused: true })).toBeNull();
    expect(trimRawMetadata({})).toBeNull();
  });

  it("does not mutate the input object", () => {
    const raw = { transcript: "a", extra: "b" };
    const copy = { ...raw };
    trimRawMetadata(raw);
    expect(raw).toEqual(copy);
  });
});
