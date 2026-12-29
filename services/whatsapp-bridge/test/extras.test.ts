import { describe, expect, it } from "vitest";

import {
  callEvent,
  contactEvent,
  groupParticipant,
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
      name_source: "saved",
      saved_name: "Daniel",
      phone_number: "+420735232768",
    });
  });

  it("never invents a phone number from LID digits", () => {
    const event = contactEvent({ id: "28183659290703@lid", name: "Daniel" });
    expect(event).toEqual({
      remote_id: "28183659290703@lid",
      name: "Daniel",
      name_source: "saved",
      saved_name: "Daniel",
    });
    expect(event).not.toHaveProperty("phone_number");

    // `phoneNumber` itself can be a LID; it is still not a number.
    const lidPhone = contactEvent({
      id: "28183659290703@lid",
      name: "Daniel",
      phoneNumber: "28183659290703@lid",
    });
    expect(lidPhone).toEqual({
      remote_id: "28183659290703@lid",
      name: "Daniel",
      name_source: "saved",
      saved_name: "Daniel",
    });
    expect(lidPhone).not.toHaveProperty("phone_number");
  });

  it("prefers an explicit mapping answer over the raw LID", () => {
    const event = contactEvent(
      { id: "28183659290703@lid" },
      "420735232768:3@s.whatsapp.net",
    );
    expect(event?.remote_id).toBe("420735232768@s.whatsapp.net");
    expect(event?.lid_remote_id).toBe("28183659290703@lid");
    // A real PN answer is also a valid phone number.
    expect(event?.phone_number).toBe("+420735232768");
  });

  it("ignores a resolver answer that is itself a LID", () => {
    const event = contactEvent(
      { id: "28183659290703@lid", name: "Daniel" },
      "28183659290703@lid",
    );
    expect(event).toEqual({
      remote_id: "28183659290703@lid",
      name: "Daniel",
      name_source: "saved",
      saved_name: "Daniel",
    });
    expect(event).not.toHaveProperty("lid_remote_id");
    expect(event).not.toHaveProperty("phone_number");
  });

  it("keeps the phone fallback for a real PN contact", () => {
    const event = contactEvent({ id: "420735232768@s.whatsapp.net" });
    expect(event?.remote_id).toBe("420735232768@s.whatsapp.net");
    expect(event?.phone_number).toBe("+420735232768");
    expect(event).not.toHaveProperty("lid_remote_id");
  });

  it("ignores a masked placeholder name and falls back to the next valid name", () => {
    const event = contactEvent({
      id: "420735232768@s.whatsapp.net",
      name: "+420∙∙∙∙∙∙∙56",
      notify: "Tadeáš Kótka",
    });
    expect(event?.name).toBe("Tadeáš Kótka");

    const verified = contactEvent({
      id: "420735232768@s.whatsapp.net",
      name: "+420•••••••56",
      verifiedName: "Tadeáš Kótka",
      notify: "Tady",
    });
    expect(verified?.name).toBe("Tadeáš Kótka");

    const maskedOnly = contactEvent({
      id: "420735232768@s.whatsapp.net",
      name: "+420******56",
    });
    expect(maskedOnly).not.toHaveProperty("name");
  });

  it("drops group, broadcast and newsletter contact rows", () => {
    expect(
      contactEvent({
        id: "120363041208266147@g.us",
        name: "Team",
      }),
    ).toBeNull();
    expect(
      contactEvent({
        id: "123456@broadcast",
        name: "Broadcast",
      }),
    ).toBeNull();
    expect(
      contactEvent({
        id: "123456@newsletter",
        name: "News",
      }),
    ).toBeNull();
  });

  it("keeps saved > verified > notify priority and never downgrades a known saved name", () => {
    const saved = contactEvent({
      id: "420735232768@s.whatsapp.net",
      name: "Wookie <3",
      verifiedName: "Business Name",
      notify: "Damian Losos",
    });
    expect(saved).toMatchObject({
      name: "Wookie <3",
      name_source: "saved",
      saved_name: "Wookie <3",
      verified_name: "Business Name",
      notify_name: "Damian Losos",
    });

    const verified = contactEvent({
      id: "420735232768@s.whatsapp.net",
      verifiedName: "Business Name",
      notify: "Damian Losos",
    });
    expect(verified).toMatchObject({
      name: "Business Name",
      name_source: "verified",
      verified_name: "Business Name",
      notify_name: "Damian Losos",
    });

    // A later push-name update carries `known` state from the contact map and
    // must not replace the saved address-book name.
    const notifyUpdate = contactEvent(
      {
        id: "420735232768@s.whatsapp.net",
        notify: "Damian Losos",
      },
      undefined,
      { saved_name: "Wookie <3", notify_name: "Damian Losos" },
    );
    expect(notifyUpdate).toMatchObject({
      name: "Wookie <3",
      name_source: "saved",
      saved_name: "Wookie <3",
      notify_name: "Damian Losos",
    });

    // Even without remembered state, a notify-only event never erases the
    // saved name inside a combined payload.
    const savedThenPush = contactEvent(
      {
        id: "420735232768@s.whatsapp.net",
        name: "Wookie <3",
        notify: "Damian Losos",
      },
      undefined,
      { saved_name: "Wookie <3" },
    );
    expect(savedThenPush?.name).toBe("Wookie <3");
    expect(savedThenPush?.name_source).toBe("saved");
  });

  it("never falls back to an opaque username or opaque token as a display name", () => {
    const usernameOnly = contactEvent({
      id: "420722716449@s.whatsapp.net",
      username: "d5ifzkzfxtjnzas5yrrzslrzs",
      phoneNumber: "+420722716449",
    });
    expect(usernameOnly).not.toHaveProperty("name");
    expect(usernameOnly).not.toHaveProperty("name_source");
    expect(usernameOnly?.phone_number).toBe("+420722716449");

    const humanUsername = contactEvent({
      id: "420722716449@s.whatsapp.net",
      username: "damian.losos",
    });
    expect(humanUsername).not.toHaveProperty("name");

    const opaqueName = contactEvent({
      id: "420722716449@s.whatsapp.net",
      name: "d5ifzkzfxtjnzas5yrrzslrzs",
      notify: "Damian Losos",
    });
    expect(opaqueName?.name).toBe("Damian Losos");
    expect(opaqueName?.name_source).toBe("notify");
    expect(opaqueName).not.toHaveProperty("saved_name");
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

describe("call events", () => {
  const baseCall = {
    chatId: "15551234567@s.whatsapp.net",
    from: "15551234567@s.whatsapp.net",
    id: "call-1",
    date: new Date("2026-12-22T10:00:00.000Z"),
    status: "offer" as const,
    offline: false,
  };

  it("never turns a LID caller into a phone number", () => {
    const event = callEvent({ ...baseCall, callerPn: "28183659290703@lid" });
    expect(event).not.toHaveProperty("caller_phone_number");
  });

  it("formats a real PN caller as E.164 and keeps an already-formatted one", () => {
    expect(
      callEvent({ ...baseCall, callerPn: "420735232768@s.whatsapp.net" })
        .caller_phone_number,
    ).toBe("+420735232768");
    expect(
      callEvent({ ...baseCall, callerPn: "+420735232768" })
        .caller_phone_number,
    ).toBe("+420735232768");
  });
});

describe("group participants", () => {
  it("uses the normalized contact id so a device suffix or LID cannot fork a row", () => {
    expect(
      groupParticipant({ id: "420735232768:3@s.whatsapp.net" })?.remote_id,
    ).toBe("420735232768@s.whatsapp.net");
    // A LID with a phone number from WhatsApp resolves to its PN contact.
    expect(
      groupParticipant({
        id: "28183659290703@lid",
        phoneNumber: "+420735232768",
      })?.remote_id,
    ).toBe("420735232768@s.whatsapp.net");
    // Without a mapping the LID stays the identity, never fake digits.
    expect(
      groupParticipant({ id: "28183659290703@lid" })?.remote_id,
    ).toBe("28183659290703@lid");
  });
});
