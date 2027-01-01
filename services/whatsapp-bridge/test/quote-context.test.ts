import { describe, expect, it } from "vitest";

import {
  DELETED_QUOTE_PLACEHOLDER_TEXT,
  VIEW_ONCE_PLACEHOLDER_TEXT,
  buildCrossChatContextInfo,
  buildQuotedMessagePayload,
  normalizeQuoteJid,
  normalizeQuoteParticipant,
  normalizeQuoteStanzaId,
  normalizeReplySnapshot,
  readRequestReplyContext,
  snapshotToBridgeQuotedSnapshot,
} from "../src/whatsapp/quote-context.js";

describe("quote context JID validation", () => {
  it("normalizes user/chat JIDs, device suffixes and c.us aliases", () => {
    expect(normalizeQuoteJid("120363041208266147@g.us")).toBe(
      "120363041208266147@g.us",
    );
    expect(normalizeQuoteJid("420735232768:12@c.us")).toBe(
      "420735232768@s.whatsapp.net",
    );
    expect(normalizeQuoteJid("+420735232768@s.whatsapp.net")).toBe(
      "420735232768@s.whatsapp.net",
    );
    expect(normalizeQuoteJid("125413296730353:3@lid")).toBe(
      "125413296730353@lid",
    );
    expect(normalizeQuoteJid("status@broadcast")).toBe("status@broadcast");
    expect(normalizeQuoteJid("not a jid")).toBeNull();
    expect(normalizeQuoteJid("120363041208266147")).toBeNull();
    expect(normalizeQuoteJid("")).toBeNull();
  });

  it("only accepts direct person JIDs as a quote participant", () => {
    expect(normalizeQuoteParticipant("420792266256:4@s.whatsapp.net")).toBe(
      "420792266256@s.whatsapp.net",
    );
    expect(normalizeQuoteParticipant("125413296730353@lid")).toBe(
      "125413296730353@lid",
    );
    expect(normalizeQuoteParticipant("120363041208266147@g.us")).toBeNull();
    expect(normalizeQuoteParticipant("status@broadcast")).toBeNull();
    expect(normalizeQuoteParticipant("garbage")).toBeNull();
  });

  it("rejects invalid stanza ids", () => {
    expect(normalizeQuoteStanzaId("3EB090C72340AC502C4C1F")).toBe(
      "3EB090C72340AC502C4C1F",
    );
    expect(normalizeQuoteStanzaId("  id-1  ")).toBe("id-1");
    expect(normalizeQuoteStanzaId("")).toBeNull();
    expect(normalizeQuoteStanzaId("has space")).toBeNull();
    expect(normalizeQuoteStanzaId("line\nbreak")).toBeNull();
    expect(normalizeQuoteStanzaId("x".repeat(257))).toBeNull();
  });
});

describe("reply snapshot normalization", () => {
  it("accepts snake and camel aliases and bounds text", () => {
    const long = "a".repeat(260);
    const snapshot = normalizeReplySnapshot({
      remoteId: "quoted-id",
      senderRemoteId: "420792266256@s.whatsapp.net",
      senderName: "Alice",
      kind: "IMAGE",
      textSnippet: long,
      mediaKind: "image",
      mediaMimeType: "IMAGE/JPEG",
      viewOnce: false,
      fromMe: true,
    });
    expect(snapshot).toMatchObject({
      remote_id: "quoted-id",
      sender_remote_id: "420792266256@s.whatsapp.net",
      sender_name: "Alice",
      kind: "image",
      media_kind: "image",
      media_mime_type: "image/jpeg",
      view_once: false,
      from_me: true,
    });
    expect(Array.from(snapshot?.text ?? "").length).toBe(201);
    expect(snapshot?.text?.endsWith("…")).toBe(true);
  });

  it("drops invalid mimetypes/participants instead of forwarding them", () => {
    const snapshot = normalizeReplySnapshot({
      kind: "document",
      media_kind: "document",
      media_mime_type: "not a mime",
      sender_remote_id: "120363041208266147@g.us",
      text: "  \n caption \t ",
    });
    expect(snapshot).toMatchObject({
      kind: "document",
      media_kind: "document",
      text: "caption",
    });
    expect(snapshot?.media_mime_type).toBeUndefined();
    expect(snapshot?.sender_remote_id).toBeUndefined();
  });

  it("returns null for non-object snapshots", () => {
    expect(normalizeReplySnapshot(null)).toBeNull();
    expect(normalizeReplySnapshot("text")).toBeNull();
    expect(normalizeReplySnapshot([])).toBeNull();
  });

  it("reads snake and camel private-reply request fields", () => {
    expect(
      readRequestReplyContext({
        remote_id: "1@s.whatsapp.net",
        text: "hi",
        reply_to_remote_id: "id",
        replyToChatRemoteId: "120363041208266147@g.us",
        replyToParticipant: "420792266256@s.whatsapp.net",
        replyToSnapshot: { text: "x" },
        replyToFromMe: true,
        view_once: false,
        media: null,
        poll: null,
      }),
    ).toEqual({
      chatRemoteId: "120363041208266147@g.us",
      participant: "420792266256@s.whatsapp.net",
      snapshot: { text: "x" },
      fromMe: true,
    });
  });
});

describe("safe quotedMessage payload builder", () => {
  it("uses conversation for text, empty fallback, deleted and view-once", () => {
    expect(
      buildQuotedMessagePayload(
        normalizeReplySnapshot({ kind: "text", text_snippet: "hello" }),
      ),
    ).toEqual({ conversation: "hello" });
    expect(buildQuotedMessagePayload(null)).toEqual({ conversation: "" });
    expect(
      buildQuotedMessagePayload(normalizeReplySnapshot({ deleted: true })),
    ).toEqual({ conversation: DELETED_QUOTE_PLACEHOLDER_TEXT });
    expect(
      buildQuotedMessagePayload(
        normalizeReplySnapshot({
          kind: "image",
          media_kind: "image",
          view_once: true,
          text_snippet: "secret caption",
        }),
      ),
    ).toEqual({ conversation: VIEW_ONCE_PLACEHOLDER_TEXT });
  });

  it("builds metadata-only media placeholders with captions only where valid", () => {
    expect(
      buildQuotedMessagePayload(
        normalizeReplySnapshot({
          kind: "image",
          media_kind: "image",
          media_mime_type: "image/png",
          text_snippet: "photo caption",
        }),
      ),
    ).toEqual({
      imageMessage: { mimetype: "image/png", caption: "photo caption" },
    });
    expect(
      buildQuotedMessagePayload(
        normalizeReplySnapshot({ media_kind: "video", text: "clip" }),
      ),
    ).toEqual({
      videoMessage: { mimetype: "video/mp4", caption: "clip" },
    });
    expect(
      buildQuotedMessagePayload(
        normalizeReplySnapshot({
          media_kind: "document",
          media_mime_type: "application/pdf",
          text: "doc caption",
          file_name: "secret.pdf",
        }),
      ),
    ).toEqual({
      documentMessage: {
        mimetype: "application/pdf",
        caption: "doc caption",
      },
    });
    expect(
      buildQuotedMessagePayload(
        normalizeReplySnapshot({
          media_kind: "audio",
          media_mime_type: "audio/ogg",
          text: "transcript",
        }),
      ),
    ).toEqual({ audioMessage: { mimetype: "audio/ogg" } });
    expect(
      buildQuotedMessagePayload(
        normalizeReplySnapshot({
          media_kind: "sticker",
          text: "caption",
        }),
      ),
    ).toEqual({ stickerMessage: { mimetype: "image/webp" } });
  });

  it("builds explicit cross-chat contextInfo with source chat", () => {
    expect(
      buildCrossChatContextInfo({
        sourceChatJid: "120363041208266147@g.us",
        stanzaId: "SOURCE",
        participant: "420792266256@s.whatsapp.net",
        quotedMessage: { conversation: "hi" },
      }),
    ).toEqual({
      stanzaId: "SOURCE",
      remoteJid: "120363041208266147@g.us",
      participant: "420792266256@s.whatsapp.net",
      quotedMessage: { conversation: "hi" },
    });
  });

  it("maps snapshots to sanitized bridge event snapshots", () => {
    expect(
      snapshotToBridgeQuotedSnapshot(
        normalizeReplySnapshot({
          kind: "image",
          media_kind: "image",
          media_mime_type: "image/jpeg",
          text_snippet: "caption",
        }),
        "SOURCE",
        "420792266256@s.whatsapp.net",
      ),
    ).toEqual({
      remote_id: "SOURCE",
      sender_remote_id: "420792266256@s.whatsapp.net",
      kind: "image",
      text_snippet: "caption",
      media_kind: "image",
      media_mime_type: "image/jpeg",
    });
    expect(
      snapshotToBridgeQuotedSnapshot(
        normalizeReplySnapshot({
          kind: "image",
          view_once: true,
          text_snippet: "secret",
        }),
        "SOURCE",
        null,
      ),
    ).toEqual({
      remote_id: "SOURCE",
      kind: "image",
      view_once: true,
    });
    expect(snapshotToBridgeQuotedSnapshot(null, null, null)).toBeUndefined();
  });
});
