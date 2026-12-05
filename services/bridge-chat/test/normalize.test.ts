import { describe, expect, it } from "vitest";

import {
  normalizeTelegramMessage,
  normalizeTelegramPoll,
  telegramMediaDescriptor,
} from "../src/adapters/telegram.js";
import {
  normalizeDiscordMessage,
  normalizeDiscordPoll,
} from "../src/adapters/discord.js";
import { normalizeSlackMessage } from "../src/adapters/slack.js";
import { pollUuid } from "../src/polls.js";
import {
  normalizeMatrixMessage,
  normalizeMatrixPollStart,
} from "../src/adapters/matrix.js";

const TELEGRAM_CHAT = {
  id: 42,
  type: "private",
  first_name: "Alice",
  username: "alice",
};

function telegramMessage(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    message_id: 100,
    date: 1_700_000_000,
    chat: TELEGRAM_CHAT,
    from: { id: 7, first_name: "Alice", username: "alice" },
    ...extra,
  };
}

describe("telegram normalization", () => {
  it("maps text, reply, thread, and mentions", () => {
    const normalized = normalizeTelegramMessage(
      telegramMessage({
        text: "hello @bob",
        reply_to_message: { message_id: 99 },
        message_thread_id: 5,
        entities: [{ type: "text_mention", user: { id: 8, first_name: "Bob" } }],
      }),
    );
    expect(normalized).not.toBeNull();
    expect(normalized?.chat).toEqual({
      remote_id: "42",
      title: "alice",
      kind: "direct",
    });
    expect(normalized?.message).toMatchObject({
      remote_id: "100",
      sender_remote_id: "7",
      sender_name: "Alice",
      text: "hello @bob",
      reply_to_remote_id: "99",
      thread_id: "5",
      kind: "text",
      view_once: false,
      ephemeral: false,
    });
    expect(normalized?.message.mentions.map((mention) => mention.id)).toEqual([
      "8",
      "@bob",
    ]);
  });

  it("maps voice notes with duration", () => {
    const normalized = normalizeTelegramMessage(
      telegramMessage({
        voice: { file_id: "voice-file", mime_type: "audio/ogg", duration: 7 },
      }),
    );
    expect(normalized?.message.kind).toBe("voice");
    expect(normalized?.message.voice_duration_ms).toBe(7_000);
    expect(normalized?.media).toMatchObject({
      fileId: "voice-file",
      kind: "voice",
      durationMs: 7_000,
    });
  });

  it("maps native polls and aggregate voter counts", () => {
    const poll = normalizeTelegramPoll({
      id: "poll-1",
      question: "Lunch?",
      options: [
        { text: "Pizza", voter_count: 3 },
        { text: "Soup", voter_count: 1 },
      ],
      is_closed: false,
      is_anonymous: true,
      allows_multiple_answers: false,
      close_date: 1_700_003_600,
    });
    expect(poll).toMatchObject({
      id: pollUuid("poll-1"),
      question: "Lunch?",
      native: true,
      anonymous: true,
      multiple: false,
      closed: false,
      options: [
        { id: "opt-1", text: "Pizza" },
        { id: "opt-2", text: "Soup" },
      ],
      totals: [
        { option_id: "opt-1", count: 3 },
        { option_id: "opt-2", count: 1 },
      ],
    });
    expect(poll?.votes).toEqual([]);
  });

  it("maps Telegram media spoilers to view-once flags", () => {
    const normalized = normalizeTelegramMessage(
      telegramMessage({
        has_media_spoiler: true,
        photo: [{ file_id: "photo", width: 100, height: 100 }],
      }),
    );
    expect(normalized?.message.view_once).toBe(true);
  });

  it("detects stickers and photos", () => {
    expect(
      telegramMediaDescriptor({
        sticker: { file_id: "s1", is_video: false, width: 512, height: 512 },
      }),
    ).toMatchObject({ kind: "sticker", mimeType: "image/webp", width: 512 });
    expect(
      telegramMediaDescriptor({
        photo: [
          { file_id: "small", width: 90, height: 90 },
          { file_id: "large", width: 1280, height: 720 },
        ],
      }),
    ).toMatchObject({ kind: "image", fileId: "large", width: 1280 });
  });
});

describe("discord normalization", () => {
  it("maps text, reply, mention, and attachment", () => {
    const normalized = normalizeDiscordMessage({
      id: "m1",
      channel_id: "c1",
      author: { id: "u1", username: "alice", global_name: "Alice" },
      content: "hello <@u2>",
      timestamp: "2026-01-01T00:00:00.000Z",
      message_reference: { message_id: "m0" },
      mentions: [{ id: "u2", username: "bob" }],
      attachments: [
        {
          url: "https://cdn.example/a.png",
          filename: "a.png",
          content_type: "image/png",
          width: 10,
          height: 20,
        },
      ],
    });
    expect(normalized?.chatId).toBe("c1");
    expect(normalized?.message).toMatchObject({
      remote_id: "m1",
      sender_remote_id: "u1",
      sender_name: "Alice",
      text: "hello <@u2>",
      reply_to_remote_id: "m0",
      kind: "image",
    });
    expect(normalized?.message.mentions).toEqual([{ id: "u2", name: "bob" }]);
    expect(normalized?.media).toMatchObject({
      kind: "image",
      mimeType: "image/png",
      fileName: "a.png",
    });
  });

  it("marks Discord voice messages and exposes duration/waveform", () => {
    const normalized = normalizeDiscordMessage({
      id: "m2",
      channel_id: "c1",
      author: { id: "u1", username: "alice" },
      content: "",
      timestamp: "2026-01-01T00:00:00.000Z",
      flags: 8192,
      attachments: [
        {
          url: "https://cdn.example/voice.ogg",
          filename: "voice-message.ogg",
          content_type: "audio/ogg",
          duration_secs: 2.5,
          waveform: Buffer.from([0, 128, 255]).toString("base64"),
        },
      ],
    });
    expect(normalized?.message.kind).toBe("voice");
    expect(normalized?.message.voice_duration_ms).toBe(2_500);
    expect(normalized?.message.waveform).toEqual([0, 50, 100]);
  });

  it("maps native polls with result counts", () => {
    const poll = normalizeDiscordPoll(
      {
        question: { text: "Lunch?" },
        answers: [
          { answer_id: 1, poll_media: { text: "Pizza" } },
          { answer_id: 2, poll_media: { text: "Soup" } },
        ],
        allow_multiselection: true,
        expiry: "2026-01-02T00:00:00.000Z",
        results: {
          is_finalized: true,
          answer_counts: [
            { id: 1, count: 4, me_voted: false },
            { id: 2, count: 2, me_voted: false },
          ],
        },
      },
      "poll-message-id",
    );
    expect(poll).toMatchObject({
      id: pollUuid("poll-message-id"),
      question: "Lunch?",
      multiple: true,
      closed: true,
      native: true,
      anonymous: true,
      totals: [
        { option_id: "1", count: 4 },
        { option_id: "2", count: 2 },
      ],
    });
  });
});

describe("slack normalization", () => {
  it("maps files, threads, and mentions", () => {
    const normalized = normalizeSlackMessage({
      type: "message",
      subtype: "file_share",
      channel: "C1",
      user: "U1",
      text: "file for <@U12345678>",
      ts: "1700000000.000100",
      thread_ts: "1700000000.000001",
      files: [
        {
          id: "F1",
          name: "photo.jpg",
          mimetype: "image/jpeg",
          url_private_download: "https://files.slack.com/photo.jpg",
          original_w: 800,
          original_h: 600,
        },
      ],
    });
    expect(normalized?.channelId).toBe("C1");
    expect(normalized?.message).toMatchObject({
      remote_id: "1700000000.000100",
      reply_to_remote_id: "1700000000.000001",
      thread_id: "1700000000.000001",
      kind: "image",
      text: "file for <@U12345678>",
    });
    expect(normalized?.message.mentions).toEqual([{ id: "U12345678", name: null }]);
    expect(normalized?.files[0]).toMatchObject({
      kind: "image",
      fileName: "photo.jpg",
      width: 800,
    });
  });

  it("marks ephemeral Slack messages without pretending to support view-once", () => {
    const normalized = normalizeSlackMessage({
      type: "message",
      channel: "C1",
      user: "U12345678",
      text: "secret",
      ts: "1.2",
      hidden: true,
    });
    expect(normalized?.message.ephemeral).toBe(true);
    expect(normalized?.message.view_once).toBe(false);
  });

  it("ignores bot echo metadata but exposes it to the session", () => {
    const normalized = normalizeSlackMessage({
      type: "message",
      subtype: "bot_message",
      channel: "C1",
      bot_id: "B1",
      text: "bot",
      ts: "1.2",
    });
    expect(normalized?.isBot).toBe(true);
    expect(normalized?.botId).toBe("B1");
  });
});

describe("matrix normalization", () => {
  it("maps text with reply and mentions", () => {
    const normalized = normalizeMatrixMessage({
      event_id: "$evt1",
      room_id: "!room:example.org",
      sender: "@alice:example.org",
      origin_server_ts: 1_700_000_000_000,
      type: "m.room.message",
      content: {
        msgtype: "m.text",
        body: "hello",
        "m.relates_to": { "m.in_reply_to": { event_id: "$evt0" } },
        "m.mentions": { user_ids: ["@bob:example.org"] },
      },
    });
    expect(normalized?.roomId).toBe("!room:example.org");
    expect(normalized?.message).toMatchObject({
      remote_id: "$evt1",
      sender_remote_id: "@alice:example.org",
      reply_to_remote_id: "$evt0",
      text: "hello",
      kind: "text",
    });
    expect(normalized?.message.mentions).toEqual([
      { id: "@bob:example.org", name: null },
    ]);
  });

  it("maps edits without emitting a duplicate message", () => {
    const normalized = normalizeMatrixMessage({
      event_id: "$edit1",
      room_id: "!room:example.org",
      sender: "@alice:example.org",
      origin_server_ts: 1_700_000_000_000,
      type: "m.room.message",
      content: {
        msgtype: "m.text",
        body: "* edited",
        "m.new_content": { msgtype: "m.text", body: "edited" },
        "m.relates_to": { rel_type: "m.replace", event_id: "$orig" },
      },
    });
    expect(normalized?.editOf).toBe("$orig");
    expect(normalized?.message.text).toBe("edited");
  });

  it("maps MSC3381 polls", () => {
    const poll = normalizeMatrixPollStart({
      event_id: "$poll",
      sender: "@alice:example.org",
      origin_server_ts: 1_700_000_000_000,
      type: "org.matrix.msc3381.poll.start",
      content: {
        "org.matrix.msc1767.text": "Lunch?",
        "org.matrix.msc3381.poll.start": {
          kind: "org.matrix.msc3381.poll.undisclosed",
          max_selections: 2,
          question: { "org.matrix.msc1767.text": "Lunch?" },
          answers: [
            { id: "pizza", "org.matrix.msc1767.text": "Pizza" },
            { id: "soup", "org.matrix.msc1767.text": "Soup" },
          ],
        },
      },
    });
    expect(poll).toMatchObject({
      id: pollUuid("$poll"),
      question: "Lunch?",
      multiple: true,
      anonymous: true,
      native: true,
      expires_at: null,
      options: [
        { id: "pizza", text: "Pizza" },
        { id: "soup", text: "Soup" },
      ],
    });
  });

  it("maps voice notes with duration and waveform", () => {
    const normalized = normalizeMatrixMessage({
      event_id: "$voice",
      room_id: "!room:example.org",
      sender: "@alice:example.org",
      origin_server_ts: 1_700_000_000_000,
      type: "m.room.message",
      content: {
        msgtype: "m.audio",
        body: "voice.ogg",
        url: "mxc://example.org/media",
        info: { mimetype: "audio/ogg", duration: 3, size: 1000 },
        "org.matrix.msc3245.voice": {},
        "org.matrix.msc1767.audio": { duration: 3, waveform: [0, 25, 100] },
      },
    });
    expect(normalized?.message.kind).toBe("voice");
    expect(normalized?.message.voice_duration_ms).toBe(3_000);
    expect(normalized?.message.waveform).toEqual([0, 25, 100]);
  });

  it("maps view-once flags honestly when a client sends them", () => {
    const normalized = normalizeMatrixMessage({
      event_id: "$once",
      room_id: "!room:example.org",
      sender: "@alice:example.org",
      origin_server_ts: 1_700_000_000_000,
      type: "m.room.message",
      content: {
        msgtype: "m.image",
        body: "secret.jpg",
        url: "mxc://example.org/secret",
        "org.matrix.msc4144.once": true,
      },
    });
    expect(normalized?.message.view_once).toBe(true);
  });
});
