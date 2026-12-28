//Co-created by ai DeepSeek V4.1 Flash 1017

import { describe, expect, it } from "vitest";

import {
  BRIDGE_SOURCES,
  LOCAL_SOURCE_ID,
  LOCAL_SOURCE_METADATA,
  SOURCE_METADATA,
} from "@ppipac/contracts";

describe("local source contract", () => {
  it("identifies the server-local room as ppipac", () => {
    expect(LOCAL_SOURCE_ID).toBe("local");
    expect(LOCAL_SOURCE_METADATA.id).toBe("local");
    expect(LOCAL_SOURCE_METADATA.label).toBe("ppipac");
    expect(LOCAL_SOURCE_METADATA.credential_fields).toEqual([]);
    expect(SOURCE_METADATA.local).toBe(LOCAL_SOURCE_METADATA);
  });

  it("advertises text only", () => {
    expect(LOCAL_SOURCE_METADATA.capabilities).toEqual({
      text: true,
      media: false,
      attachments: false,
      reactions: false,
      replies: false,
      threads: false,
      edits: false,
      deletes: false,
      native_polls: false,
      local_polls: false,
      read_receipts: false,
      typing: false,
      presence: false,
      voice: false,
      stickers: false,
      mentions: false,
      private_reply: false,
      pin: false,
    });
  });

  it("advertises private replies only on WhatsApp", () => {
    expect(SOURCE_METADATA.whatsapp.capabilities.private_reply).toBe(true);
    expect(SOURCE_METADATA.local.capabilities.private_reply).toBe(false);
    for (const source of BRIDGE_SOURCES.filter((id) => id !== "whatsapp")) {
      expect(SOURCE_METADATA[source].capabilities.private_reply).toBe(false);
    }
  });

  it("covers every chat source without treating local or sms as a bridge", () => {
    expect(Object.keys(SOURCE_METADATA).sort()).toEqual(
      [...BRIDGE_SOURCES, "sms", "local"].sort(),
    );
    expect(BRIDGE_SOURCES).not.toContain("local");
    expect(BRIDGE_SOURCES).not.toContain("sms");
    for (const source of BRIDGE_SOURCES) {
      expect(SOURCE_METADATA[source].id).toBe(source);
      expect(SOURCE_METADATA[source].capabilities.text).toBe(true);
    }
  });

  it("describes SMS as a text-only server-owned source", () => {
    const sms = SOURCE_METADATA.sms;
    expect(sms.id).toBe("sms");
    expect(sms.label).toBe("SMS");
    expect(sms.credential_fields).toEqual([]);
    expect(sms.capabilities).toEqual({
      text: true,
      media: false,
      attachments: false,
      reactions: false,
      replies: false,
      threads: false,
      edits: false,
      deletes: false,
      native_polls: false,
      local_polls: false,
      read_receipts: false,
      typing: false,
      presence: false,
      voice: false,
      stickers: false,
      mentions: false,
      private_reply: false,
      pin: false,
    });
  });
});
