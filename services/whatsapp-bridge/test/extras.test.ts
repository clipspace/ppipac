import { describe, expect, it } from "vitest";

import {
  contactEvent,
  receiptEntryFromBaileys,
  receiptEvents,
} from "../src/whatsapp/extras.js";

describe("contact events", () => {
  it("maps a LID contact through the phone number WhatsApp supplied", () => {
    const event = contactEvent({
      id: "28183659290703@lid",
      phoneNumber: "+420735232768",
      name: "Daniel",
    });
    expect(event).toEqual({
      remote_id: "420735232768@s.whatsapp.net",
      lid_remote_id: "28183659290703@lid",
      name: "Daniel",
      phone_number: "+420735232768",
    });
  });

  it("never invents a phone number from LID digits", () => {
    const event = contactEvent({ id: "28183659290703@lid", name: "Daniel" });
    expect(event).toEqual({
      remote_id: "28183659290703@lid",
      name: "Daniel",
    });
    expect(event).not.toHaveProperty("phone_number");
  });

  it("prefers an explicit mapping answer over the raw LID", () => {
    const event = contactEvent(
      { id: "28183659290703@lid" },
      "420735232768:3@s.whatsapp.net",
    );
    expect(event?.remote_id).toBe("420735232768@s.whatsapp.net");
    expect(event?.lid_remote_id).toBe("28183659290703@lid");
    expect(event).not.toHaveProperty("phone_number");
  });

  it("keeps the phone fallback for a real PN contact", () => {
    const event = contactEvent({ id: "420735232768@s.whatsapp.net" });
    expect(event?.remote_id).toBe("420735232768@s.whatsapp.net");
    expect(event?.phone_number).toBe("+420735232768");
    expect(event).not.toHaveProperty("lid_remote_id");
  });

  it("carries the LID twin of a PN contact so the server can alias it", () => {
    const event = contactEvent({
      id: "420735232768:3@s.whatsapp.net",
      lid: "28183659290703@lid",
    });
    expect(event?.remote_id).toBe("420735232768@s.whatsapp.net");
    expect(event?.lid_remote_id).toBe("28183659290703@lid");
  });
});

describe("receipt events", () => {
  it("maps a multi-reader receipt and keeps each reader on its message", () => {
    const events = receiptEvents([
      {
        chatId: "120363@g.us",
        messageId: "m1",
        status: "read",
        timestampMs: 1_000,
        readerId: "111@s.whatsapp.net",
      },
      {
        chatId: "120363@g.us",
        messageId: "m1",
        status: "read",
        timestampMs: 2_000,
        readerId: "222@lid",
      },
      // A replay of the first reader with an older stamp must not move it back.
      {
        chatId: "120363@g.us",
        messageId: "m1",
        status: "read",
        timestampMs: 500,
        readerId: "111@s.whatsapp.net",
      },
      {
        chatId: "120363@g.us",
        messageId: "m2",
        status: "read",
        timestampMs: 3_000,
        readerId: "111@s.whatsapp.net",
      },
    ]);

    expect(events).toHaveLength(1);
    const event = events[0]!;
    expect(event.chat_remote_id).toBe("120363@g.us");
    expect(event.status).toBe("read");
    expect([...event.message_remote_ids].sort()).toEqual(["m1", "m2"]);
    expect(event.timestamp).toBe(new Date(3_000).toISOString());
    expect(event.readers).toEqual([
      {
        message_remote_id: "m1",
        user_remote_id: "111@s.whatsapp.net",
        timestamp: new Date(1_000).toISOString(),
      },
      {
        message_remote_id: "m1",
        user_remote_id: "222@lid",
        timestamp: new Date(2_000).toISOString(),
      },
      {
        message_remote_id: "m2",
        user_remote_id: "111@s.whatsapp.net",
        timestamp: new Date(3_000).toISOString(),
      },
    ]);
  });

  it("keeps an aggregate-only ack readerless instead of inventing one", () => {
    const [event] = receiptEvents([
      {
        chatId: "1555@s.whatsapp.net",
        messageId: "m1",
        status: "delivered",
        timestampMs: 1_000,
      },
    ]);
    expect(event?.readers).toEqual([]);
    expect(event?.message_remote_ids).toEqual(["m1"]);
  });

  it("drops readers from a delivered group receipt even when Baileys names them", () => {
    const [event] = receiptEvents([
      {
        chatId: "120363@g.us",
        messageId: "m1",
        status: "delivered",
        timestampMs: 1_000,
        readerId: "111@s.whatsapp.net",
      },
    ]);
    expect(event?.status).toBe("delivered");
    expect(event?.readers).toEqual([]);
  });

  it("only maps readTimestamp to a reader; delivery and played carry none", () => {
    expect(
      receiptEntryFromBaileys("120363@g.us", "m1", {
        receiptTimestamp: 1_700_000_001_000,
        userJid: "111@s.whatsapp.net",
      }),
    ).toEqual({
      chatId: "120363@g.us",
      messageId: "m1",
      status: "delivered",
      timestampMs: 1_700_000_001_000,
    });
    expect(
      receiptEntryFromBaileys("120363@g.us", "m1", {
        playedTimestamp: 1_700_000_002_000,
        userJid: "111@s.whatsapp.net",
      }),
    ).toEqual({
      chatId: "120363@g.us",
      messageId: "m1",
      status: "read",
      timestampMs: 1_700_000_002_000,
    });
    expect(
      receiptEntryFromBaileys("120363@g.us", "m1", {
        readTimestamp: 1_700_000_003_000,
        userJid: "111@s.whatsapp.net",
      }),
    ).toEqual({
      chatId: "120363@g.us",
      messageId: "m1",
      status: "read",
      timestampMs: 1_700_000_003_000,
      readerId: "111@s.whatsapp.net",
    });
  });
});
