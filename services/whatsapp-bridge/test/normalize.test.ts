import { describe, expect, it } from "vitest";

import {
  canonicalChatId,
  canonicalChatIdForKey,
  isLidJid,
  isMediaDualUploadChild,
  isWhatsAppPlaceholder,
  lidLookupJid,
  resolveChatId,
  resolveChatIdForKey,
  resolveMessageSender,
  canonicalUserId,
  chatKindFromJid,
  chatTitleFallback,
  detectViewOnce,
  extractEphemeralInfo,
  extractMediaInfo,
  extractMessageAssociation,
  extractProtocolInfo,
  extractQuotedSnapshot,
  extractReplyTo,
  extractText,
  getContentType,
  isNewsletterJid,
  isReactionContent,
  isStatusBroadcast,
  mapReceiptStatus,
  messageKindFromContent,
  normalizeContent,
  normalizeUserJid,
  phoneFromJid,
  pnJidFromPhone,
  timestampToMs,
  timestampToRfc3339,
  toE164,
} from "../src/whatsapp/normalize.js";

describe("content normalization", () => {
  it("reads plain conversation text", () => {
    const content = { conversation: "hello" };
    expect(getContentType(content)).toBe("conversation");
    expect(extractText(content)).toBe("hello");
    expect(messageKindFromContent(content)).toBe("text");
  });

  it("unwraps ephemeral and extended text messages", () => {
    const content = {
      ephemeralMessage: {
        message: {
          extendedTextMessage: {
            text: "disappearing",
            contextInfo: { stanzaId: "quoted-id" },
          },
        },
      },
    };
    expect(normalizeContent(content)).toEqual({
      extendedTextMessage: {
        text: "disappearing",
        contextInfo: { stanzaId: "quoted-id" },
      },
    });
    expect(extractText(content)).toBe("disappearing");
    expect(extractReplyTo(content)).toBe("quoted-id");
  });

  it("detects and unwraps view-once wrappers", () => {
    const content = {
      viewOnceMessageV2: {
        message: {
          imageMessage: {
            mimetype: "image/jpeg",
            viewOnce: true,
            width: 640,
            height: 480,
          },
        },
      },
    };
    expect(detectViewOnce(content)).toBe(true);
    expect(extractMediaInfo(content)).toEqual({
      kind: "image",
      mimeType: "image/jpeg",
      fileName: null,
      width: 640,
      height: 480,
      durationMs: null,
    });
    expect(messageKindFromContent(content)).toBe("image");
  });

  it("detects an inner viewOnce flag without a wrapper", () => {
    const content = {
      videoMessage: { mimetype: "video/mp4", viewOnce: true },
    };
    expect(detectViewOnce(content)).toBe(true);
    expect(extractMediaInfo(content)).toMatchObject({ kind: "video" });
    expect(detectViewOnce({ videoMessage: { mimetype: "video/mp4" } })).toBe(false);
  });

  it("does not flag ordinary media as view-once", () => {
    const content = {
      documentMessage: {
        mimetype: "application/pdf",
        fileName: "report.pdf",
        viewOnce: false,
      },
    };
    expect(detectViewOnce(content)).toBe(false);
    expect(extractMediaInfo(content)).toMatchObject({
      kind: "document",
      fileName: "report.pdf",
    });
  });

  it("snapshots quoted text with sender, participant and bounded text", () => {
    const long = "x".repeat(260);
    const content = {
      extendedTextMessage: {
        text: "my reply",
        contextInfo: {
          stanzaId: "quoted-text-id",
          participant: "420792266256:12@s.whatsapp.net",
          pushName: "Alice",
          quotedMessage: {
            extendedTextMessage: { text: long },
          },
        },
      },
    };
    expect(extractQuotedSnapshot(content)).toEqual({
      remote_id: "quoted-text-id",
      sender_remote_id: "420792266256@s.whatsapp.net",
      sender_name: "Alice",
      kind: "text",
      text_snippet: `${"x".repeat(200)}…`,
    });
    expect(extractReplyTo(content)).toBe("quoted-text-id");
  });

  it("snapshots quoted media metadata without bytes and uses a contact fallback name", () => {
    const content = {
      imageMessage: {
        mimetype: "image/jpeg",
        caption: "look at this",
        contextInfo: {
          stanzaId: "quoted-media-id",
          participant: "420792266256@s.whatsapp.net",
          quotedMessage: {
            imageMessage: {
              mimetype: "image/jpeg",
              caption: "quoted photo caption",
              width: 800,
              height: 600,
              jpegThumbnail: new Uint8Array([1, 2, 3]),
            },
          },
        },
      },
    };
    expect(
      extractQuotedSnapshot(content, {
        senderNameFor: (id) => (id === "420792266256@s.whatsapp.net" ? "Anna" : null),
      }),
    ).toEqual({
      remote_id: "quoted-media-id",
      sender_remote_id: "420792266256@s.whatsapp.net",
      sender_name: "Anna",
      kind: "image",
      text_snippet: "quoted photo caption",
      media_kind: "image",
      media_mime_type: "image/jpeg",
    });
  });

  it("keeps a quoted view-once message generic and content-free", () => {
    const content = {
      extendedTextMessage: {
        text: "reply",
        contextInfo: {
          stanzaId: "quoted-once-id",
          participant: "420792266256@s.whatsapp.net",
          quotedMessage: {
            viewOnceMessageV2: {
              message: {
                imageMessage: {
                  mimetype: "image/jpeg",
                  caption: "private once caption",
                  viewOnce: true,
                },
              },
            },
          },
        },
      },
    };
    const snapshot = extractQuotedSnapshot(content);
    expect(snapshot).toEqual({
      remote_id: "quoted-once-id",
      sender_remote_id: "420792266256@s.whatsapp.net",
      kind: "image",
      view_once: true,
    });
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain("private once caption");
    expect(serialized).not.toContain("image/jpeg");
  });

  it("unwraps ephemeral quoted messages and ignores replies without quoted content", () => {
    expect(
      extractQuotedSnapshot({
        ephemeralMessage: {
          message: {
            extendedTextMessage: {
              text: "reply",
              contextInfo: {
                stanzaId: "quoted-ephemeral",
                quotedMessage: {
                  ephemeralMessage: {
                    message: { conversation: "ephemeral quote" },
                  },
                },
              },
            },
          },
        },
      }),
    ).toEqual({
      remote_id: "quoted-ephemeral",
      kind: "text",
      text_snippet: "ephemeral quote",
    });
    expect(
      extractQuotedSnapshot({
        extendedTextMessage: {
          text: "reply",
          contextInfo: { stanzaId: "quoted-no-content" },
        },
      }),
    ).toBeNull();
  });

  it("handles viewOnceMessageV2Extension wrappers", () => {
    const content = {
      viewOnceMessageV2Extension: {
        message: {
          videoMessage: {
            mimetype: "video/mp4",
            viewOnce: true,
            width: 720,
            height: 1280,
            seconds: 4,
          },
        },
      },
    };
    expect(detectViewOnce(content)).toBe(true);
    expect(normalizeContent(content)).toEqual({
      videoMessage: {
        mimetype: "video/mp4",
        viewOnce: true,
        width: 720,
        height: 1280,
        seconds: 4,
      },
    });
    expect(extractMediaInfo(content)).toMatchObject({
      kind: "video",
      mimeType: "video/mp4",
      width: 720,
      height: 1280,
    });
    expect(messageKindFromContent(content)).toBe("video");
  });

  it("detects view-once nested inside an ephemeral wrapper", () => {
    const content = {
      ephemeralMessage: {
        message: {
          viewOnceMessageV2: {
            message: {
              imageMessage: {
                mimetype: "image/jpeg",
                viewOnce: true,
              },
            },
          },
        },
      },
    };
    expect(detectViewOnce(content)).toBe(true);
    expect(extractEphemeralInfo(content, 86_400)).toMatchObject({
      ephemeral: true,
      durationSeconds: 86_400,
    });
    expect(messageKindFromContent(content)).toBe("image");
  });

  it("unwraps documentWithCaptionMessage without marking it view-once", () => {
    const content = {
      documentWithCaptionMessage: {
        message: {
          documentMessage: {
            mimetype: "application/pdf",
            fileName: "invoice.pdf",
            caption: "March invoice",
            fileLength: 4321,
          },
        },
      },
    };
    expect(detectViewOnce(content)).toBe(false);
    expect(extractText(content)).toBe("March invoice");
    expect(extractMediaInfo(content)).toMatchObject({
      kind: "document",
      fileName: "invoice.pdf",
      fileLength: 4321,
    });
    expect(messageKindFromContent(content)).toBe("document");
  });

  it("keeps an ordinary image message not view-once", () => {
    const content = {
      imageMessage: {
        mimetype: "image/jpeg",
        width: 800,
        height: 600,
      },
    };
    expect(detectViewOnce(content)).toBe(false);
    expect(extractMediaInfo(content)).toMatchObject({ kind: "image" });
    expect(messageKindFromContent(content)).toBe("image");
  });

  it("keeps the stanza file length for the missing-media placeholder", () => {
    expect(
      extractMediaInfo({
        documentMessage: {
          mimetype: "application/zip",
          fileName: "x.zip",
          fileLength: 1234,
        },
      }),
    ).toMatchObject({ kind: "document", fileLength: 1234 });
    // protobufjs may hand back a Long instead of a plain number.
    expect(
      extractMediaInfo({
        documentMessage: {
          mimetype: "application/zip",
          fileLength: { toNumber: () => 2048 },
        },
      }),
    ).toMatchObject({ fileLength: 2048 });
  });

  it("extracts protocol metadata for revokes and edits", () => {
    const content = {
      protocolMessage: {
        type: 0,
        key: { id: "target-message" },
      },
    };
    expect(extractProtocolInfo(content)).toMatchObject({
      type: 0,
      targetId: "target-message",
    });
  });

  it("recognises reaction messages so they are not stored twice", () => {
    expect(
      isReactionContent({
        reactionMessage: { text: "😊", key: { id: "target" } },
      }),
    ).toBe(true);
    // Reactions wrapped in an ephemeral envelope are still reactions.
    expect(
      isReactionContent({
        ephemeralMessage: {
          message: { reactionMessage: { text: "❤️", key: { id: "target" } } },
        },
      }),
    ).toBe(true);
    expect(isReactionContent({ conversation: "😊" })).toBe(false);
    expect(isReactionContent(undefined)).toBe(false);
  });

  it("marks unrenderable add-on envelopes as system so the live path skips them", () => {
    // These reach `messages.upsert` before Baileys decrypts the add-on; the
    // bridge drops `system` rows so they do not become empty bubbles.
    for (const content of [
      { encReactionMessage: { targetMessageKey: { id: "target" } } },
      { secretEncryptedMessage: { targetMessageKey: { id: "target" } } },
      { encCommentMessage: { targetMessageKey: { id: "target" } } },
      { pollUpdateMessage: { pollCreationMessageKey: { id: "poll" } } },
      {
        senderKeyDistributionMessage: { groupId: "g" },
        messageContextInfo: {},
      },
    ]) {
      expect(messageKindFromContent(content)).toBe("system");
    }
    // Real content must keep its kind.
    expect(messageKindFromContent({ conversation: "hi" })).toBe("text");
    expect(messageKindFromContent({ imageMessage: {} })).toBe("image");
    expect(messageKindFromContent({ pollCreationMessage: {} })).toBe("poll");
  });
});

describe("media dual-upload associations", () => {
  const hdImageCompanion = {
    associatedChildMessage: {
      message: {
        imageMessage: {
          mimetype: "image/jpeg",
          caption: "same caption",
          width: 2160,
          height: 3840,
          fileLength: 1_970_000,
        },
      },
    },
    messageContextInfo: {
      messageAssociation: {
        associationType: 10, // HD_IMAGE_DUAL_UPLOAD
        parentMessageKey: { id: "parent-image", remoteJid: "1203630@g.us" },
      },
    },
  };

  it("recognises a wrapped HD image companion before unwrapping", () => {
    expect(extractMessageAssociation(hdImageCompanion)).toEqual({
      associationType: 10,
      parentMessageId: "parent-image",
    });
    expect(isMediaDualUploadChild(hdImageCompanion)).toBe(true);
    // The wrapper still unwraps to media for callers that need the payload.
    expect(normalizeContent(hdImageCompanion)).toMatchObject({
      imageMessage: { width: 2160, height: 3840 },
    });
  });

  it("recognises an unwrapped HD video companion", () => {
    const content = {
      videoMessage: { mimetype: "video/mp4", caption: "same caption" },
      messageContextInfo: {
        messageAssociation: {
          associationType: 5, // HD_VIDEO_DUAL_UPLOAD
          parentMessageKey: { id: "parent-video" },
        },
      },
    };
    expect(extractMessageAssociation(content)).toEqual({
      associationType: 5,
      parentMessageId: "parent-video",
    });
    expect(isMediaDualUploadChild(content)).toBe(true);
  });

  it("covers every media dual-upload association type", () => {
    // HD video, HD image, HEVC, AV1, streamed HD, original video/image,
    // streamed HEVC.
    for (const associationType of [5, 10, 19, 21, 22, 23, 24, 25]) {
      expect(
        isMediaDualUploadChild({
          videoMessage: { mimetype: "video/mp4" },
          messageContextInfo: {
            messageAssociation: {
              associationType,
              parentMessageKey: { id: `parent-${associationType}` },
            },
          },
        }),
      ).toBe(true);
    }
  });

  it("finds the association on a wrapper or nested payload context", () => {
    expect(
      isMediaDualUploadChild({
        associatedChildMessage: {
          message: { imageMessage: { mimetype: "image/jpeg" } },
          messageContextInfo: {
            messageAssociation: { associationType: 10 },
          },
        },
      }),
    ).toBe(true);
    expect(
      isMediaDualUploadChild({
        ephemeralMessage: {
          message: {
            associatedChildMessage: {
              message: {
                imageMessage: { mimetype: "image/jpeg" },
                messageContextInfo: {
                  messageAssociation: { associationType: 24 },
                },
              },
            },
          },
        },
      }),
    ).toBe(true);
  });

  it("leaves normal media, albums, polls, replies and other associations alone", () => {
    expect(extractMessageAssociation(undefined)).toBeNull();
    expect(isMediaDualUploadChild(undefined)).toBe(false);
    expect(
      isMediaDualUploadChild({
        imageMessage: { mimetype: "image/jpeg", caption: "plain photo" },
      }),
    ).toBe(false);
    // Album children (1) have their own separate images and must be emitted.
    expect(
      isMediaDualUploadChild({
        imageMessage: { mimetype: "image/jpeg" },
        messageContextInfo: {
          messageAssociation: {
            associationType: 1, // MEDIA_ALBUM
            parentMessageKey: { id: "album-parent" },
          },
        },
      }),
    ).toBe(false);
    // Poll media (7) and poll option additions (20) are not duplicate uploads.
    expect(
      isMediaDualUploadChild({
        imageMessage: { mimetype: "image/jpeg" },
        messageContextInfo: { messageAssociation: { associationType: 7 } },
      }),
    ).toBe(false);
    expect(
      isMediaDualUploadChild({
        pollCreationMessage: { name: "poll" },
        messageContextInfo: { messageAssociation: { associationType: 20 } },
      }),
    ).toBe(false);
    // Quoted reply context without an association is untouched.
    expect(
      isMediaDualUploadChild({
        imageMessage: {
          mimetype: "image/jpeg",
          contextInfo: {
            stanzaId: "quoted-id",
            quotedMessage: { imageMessage: { mimetype: "image/jpeg" } },
          },
        },
      }),
    ).toBe(false);
    // A status poll association is not a media dual upload either.
    expect(
      isMediaDualUploadChild({
        pollCreationMessage: { name: "poll" },
        messageContextInfo: { messageAssociation: { associationType: 4 } },
      }),
    ).toBe(false);
  });
});

describe("timestamp and JID helpers", () => {
  it("normalizes seconds and milliseconds", () => {
    expect(timestampToMs(1_700_000_000)).toBe(1_700_000_000_000);
    expect(timestampToMs(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(timestampToRfc3339(1_700_000_000)).toBe(
      new Date(1_700_000_000_000).toISOString(),
    );
  });

  it("formats phone numbers and chat kinds", () => {
    expect(phoneFromJid("15551234567:3@s.whatsapp.net")).toBe("15551234567");
    expect(toE164("15551234567@s.whatsapp.net")).toBe("+15551234567");
    expect(toE164("1203630@g.us")).toBe("+1203630");
    expect(toE164(undefined)).toBeNull();
    // A LID is an opaque identity, not a phone number; both LID domains count.
    expect(phoneFromJid("28183659290703@lid")).toBe("");
    expect(phoneFromJid("28183659290703:4@hosted.lid")).toBe("");
    expect(toE164("28183659290703@lid")).toBeNull();
    expect(toE164("28183659290703@hosted.lid")).toBeNull();
    expect(chatKindFromJid("15551234567@s.whatsapp.net")).toBe("direct");
    expect(chatKindFromJid("1203630@g.us")).toBe("group");
    expect(chatKindFromJid("1203630@newsletter")).toBe("channel");
    expect(chatKindFromJid("status@broadcast")).toBe("unknown");
  });

  it("never turns a LID into a phone JID", () => {
    expect(pnJidFromPhone("28183659290703@lid")).toBeNull();
    expect(pnJidFromPhone("28183659290703:4@lid")).toBeNull();
    expect(pnJidFromPhone("28183659290703@hosted.lid")).toBeNull();
    expect(pnJidFromPhone("+420735232768")).toBe(
      "420735232768@s.whatsapp.net",
    );
    expect(pnJidFromPhone("420735232768:3@s.whatsapp.net")).toBe(
      "420735232768@s.whatsapp.net",
    );
    expect(pnJidFromPhone(null)).toBeNull();
  });

  it("keeps group JIDs out of the title fallback", () => {
    expect(chatTitleFallback("1203630@g.us", "group")).toBe("");
    expect(chatTitleFallback("1203630@newsletter", "channel")).toBe("");
    expect(chatTitleFallback("1203630@g.us", "group", "Rodina")).toBe("Rodina");
    expect(chatTitleFallback("15551234567@s.whatsapp.net", "direct")).toBe(
      "+15551234567",
    );
    // A LID has no display name or phone number; its bare user part keeps the
    // direct chat titled without pretending to be a phone.
    expect(chatTitleFallback("28183659290703@lid", "direct")).toBe(
      "28183659290703",
    );
    expect(chatTitleFallback("28183659290703@hosted.lid", "direct")).toBe(
      "28183659290703",
    );
    expect(chatTitleFallback("28183659290703:4@lid", "direct")).toBe(
      "28183659290703",
    );
    expect(chatTitleFallback("28183659290703@lid", "direct", "Daniel")).toBe(
      "Daniel",
    );
    // A direct chat without a phone keeps a stable label instead of going blank.
    expect(chatTitleFallback("abc@s.whatsapp.net", "direct")).toBe(
      "abc@s.whatsapp.net",
    );
  });

  it("maps delivery statuses", () => {
    expect(mapReceiptStatus(2)).toBe("sent");
    expect(mapReceiptStatus(3)).toBe("delivered");
    expect(mapReceiptStatus(4)).toBe("read");
    expect(mapReceiptStatus(99)).toBeNull();
  });

  it("separates status broadcasts from real chats", () => {
    expect(isStatusBroadcast("status@broadcast")).toBe(true);
    expect(isStatusBroadcast("15551234567@s.whatsapp.net")).toBe(false);
    expect(isStatusBroadcast("1203630@g.us")).toBe(false);
    expect(isNewsletterJid("1203630@newsletter")).toBe(true);
    expect(isNewsletterJid("15551234567@s.whatsapp.net")).toBe(false);
  });
});

describe("canonical JIDs for bridge events", () => {
  it("strips the device suffix Baileys keeps on receipts", () => {
    // The live 404: the receipt named `…:61@…`, the chat row is `…@…`.
    expect(normalizeUserJid("420792266256:61@s.whatsapp.net")).toBe(
      "420792266256@s.whatsapp.net",
    );
    expect(normalizeUserJid("420792266256@s.whatsapp.net")).toBe(
      "420792266256@s.whatsapp.net",
    );
    expect(normalizeUserJid("125413296730353:4@lid")).toBe(
      "125413296730353@lid",
    );
    // Hosted users use a separate domain; the device suffix still goes.
    expect(normalizeUserJid("125413296730353:4@hosted.lid")).toBe(
      "125413296730353@hosted.lid",
    );
    expect(normalizeUserJid("125413296730353:4@hosted")).toBe(
      "125413296730353@hosted",
    );
  });

  it("prefers the phone-number twin when the primary is a LID", () => {
    expect(
      canonicalChatId("781835067549@lid", "420792266256@s.whatsapp.net"),
    ).toBe("420792266256@s.whatsapp.net");
    // A LID without a known PN twin stays a LID.
    expect(canonicalChatId("781835067549@lid")).toBe("781835067549@lid");
    // A PN primary keeps its identity even when the twin is a LID.
    expect(
      canonicalChatId("420792266256@s.whatsapp.net", "781835067549@lid"),
    ).toBe("420792266256@s.whatsapp.net");
    // Groups and status broadcasts are untouched.
    expect(canonicalChatId("120363041208266147@g.us")).toBe(
      "120363041208266147@g.us",
    );
    expect(canonicalChatId("status@broadcast")).toBe("status@broadcast");
  });

  it("strips the device suffix from senders without swapping identity", () => {
    expect(canonicalUserId("125413296730353:61@lid")).toBe(
      "125413296730353@lid",
    );
    expect(canonicalUserId("420602051566@s.whatsapp.net")).toBe(
      "420602051566@s.whatsapp.net",
    );
  });

  it("uses the alt JID only for an incoming 1:1, never for our own echo", () => {
    // Incoming from a peer behind a LID: the alt is the peer's phone JID.
    expect(
      canonicalChatIdForKey({
        remoteJid: "781835067549@lid",
        remoteJidAlt: "420603051566@s.whatsapp.net",
        fromMe: false,
      }),
    ).toBe("420603051566@s.whatsapp.net");
    // Outgoing: Baileys fills `remoteJidAlt` from `senderAlt`, which is *our*
    // JID. Swapping there would turn a peer's chat into our own number.
    expect(
      canonicalChatIdForKey({
        remoteJid: "125413296730353@lid",
        remoteJidAlt: "420792266256@s.whatsapp.net",
        fromMe: true,
      }),
    ).toBe("125413296730353@lid");
    // A device suffix is stripped in every case.
    expect(
      canonicalChatIdForKey({
        remoteJid: "420792266256:61@s.whatsapp.net",
        fromMe: true,
      }),
    ).toBe("420792266256@s.whatsapp.net");
  });
});

describe("LID mapping-aware chat ids", () => {
  const mapping = (pn: string | null) => async (_lid: string) => pn;

  it("rewrites a LID when the socket knows the PN, stripping the device suffix", async () => {
    await expect(
      resolveChatId("125413296730353@lid", null, mapping("420602051566:0@s.whatsapp.net")),
    ).resolves.toEqual({
      remoteId: "420602051566@s.whatsapp.net",
      lidRemoteId: "125413296730353@lid",
    });
  });

  it("keeps the LID when the mapping is unknown (never drops the event)", async () => {
    await expect(
      resolveChatId("125413296730353@lid", null, mapping(null)),
    ).resolves.toEqual({ remoteId: "125413296730353@lid" });
    // No resolver at all is the same as a miss.
    await expect(
      resolveChatId("125413296730353@lid", null, null),
    ).resolves.toEqual({ remoteId: "125413296730353@lid" });
  });

  it("passes @hosted.lid to the store as @lid", async () => {
    const seen: string[] = [];
    const resolve = async (lid: string) => {
      seen.push(lid);
      return "420602051566@s.whatsapp.net";
    };
    const result = await resolveChatId(
      "125413296730353:4@hosted.lid",
      null,
      resolve,
    );
    expect(seen).toEqual(["125413296730353@lid"]);
    expect(result).toEqual({
      remoteId: "420602051566@s.whatsapp.net",
      lidRemoteId: "125413296730353@hosted.lid",
    });
  });

  it("uses Sock.user for our own LID without a lookup", async () => {
    let asked = false;
    const result = await resolveChatId(
      "781835067549@lid",
      null,
      async () => {
        asked = true;
        return null;
      },
      { lid: "781835067549@lid", pn: "420792266256:61@s.whatsapp.net" },
    );
    expect(asked).toBe(false);
    expect(result).toEqual({
      remoteId: "420792266256@s.whatsapp.net",
      lidRemoteId: "781835067549@lid",
    });
  });

  it("ignores a resolver answer that is another LID (no alias loops)", async () => {
    await expect(
      resolveChatId("125413296730353@lid", null, mapping("999999@lid")),
    ).resolves.toEqual({ remoteId: "125413296730353@lid" });
  });

  it("never uses the alt twin on our own outgoing echo", async () => {
    let asked = false;
    const result = await resolveChatIdForKey(
      {
        remoteJid: "125413296730353@lid",
        remoteJidAlt: "420792266256@s.whatsapp.net",
        fromMe: true,
      },
      async () => {
        asked = true;
        return null;
      },
    );
    expect(asked).toBe(true); // the mapping is consulted, the alt is not
    expect(result.remoteId).toBe("125413296730353@lid");
  });

  it("recognises both LID domains and hosted phone users", () => {
    expect(isLidJid("125413296730353@lid")).toBe(true);
    expect(isLidJid("125413296730353@hosted.lid")).toBe(true);
    expect(isLidJid("420602051566@s.whatsapp.net")).toBe(false);
    expect(lidLookupJid("125413296730353:4@hosted.lid")).toBe(
      "125413296730353@lid",
    );
    expect(chatKindFromJid("125413296730353@hosted.lid")).toBe("direct");
    expect(chatKindFromJid("125413296730353@hosted")).toBe("direct");
  });
});

describe("message sender", () => {
  it("names the participant of a group message", () => {
    expect(
      resolveMessageSender({
        chatId: "120363041208266147@g.us",
        participant: "247570538430587@lid",
        pushName: "Lucie",
      }),
    ).toEqual({ id: "247570538430587@lid", name: "Lucie" });
  });

  it("falls back to the alt JID on an LID participant", () => {
    expect(
      resolveMessageSender({
        chatId: "120363041208266147@g.us",
        participant: "247570538430587:12@lid",
        participantAlt: "420606666758@s.whatsapp.net",
        nameFor: (id) =>
          id === "420606666758@s.whatsapp.net" ? "Lucie Šoltová" : null,
      }),
    ).toEqual({ id: "247570538430587@lid", name: "Lucie Šoltová" });
  });

  it("never makes the group itself the author", () => {
    // A history-sync row without `key.participant`: the old code stored the
    // chat id, so the group subject became the sender name of every message.
    expect(
      resolveMessageSender({ chatId: "120363041208266147@g.us" }),
    ).toEqual({ id: "", name: "" });
    expect(
      resolveMessageSender({
        chatId: "120363041208266147@g.us",
        participant: "120363041208266147@g.us",
      }),
    ).toEqual({ id: "", name: "" });
  });

  it("drops a masked push name instead of using it as the sender", () => {
    expect(
      resolveMessageSender({
        chatId: "120363041208266147@g.us",
        participant: "247570538430587@lid",
        pushName: "+420∙∙∙∙∙∙∙56",
        nameFor: (id) =>
          id === "247570538430587@lid" ? "Tadeáš Kótka" : null,
      }),
    ).toEqual({ id: "247570538430587@lid", name: "Tadeáš Kótka" });
  });

  it("keeps the peer as the author of a 1:1 message", () => {
    expect(
      resolveMessageSender({
        chatId: "420606666758@s.whatsapp.net",
        pushName: "Lucie",
      }),
    ).toEqual({ id: "420606666758@s.whatsapp.net", name: "Lucie" });
  });
});

describe("WhatsApp placeholder", () => {
  it("matches the wait-for-a-message stand-in only", () => {
    expect(
      isWhatsAppPlaceholder(
        "Waiting for this message. This may take a while. Learn more.",
      ),
    ).toBe(true);
    expect(
      isWhatsAppPlaceholder("waiting for this message. this may take a while."),
    ).toBe(true);
    expect(isWhatsAppPlaceholder("Waiting for the bus.")).toBe(false);
    expect(isWhatsAppPlaceholder(null)).toBe(false);
  });
});
