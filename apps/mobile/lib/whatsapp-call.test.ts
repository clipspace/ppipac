import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatParticipant, Contact } from "@ppipac/contracts";

const openURL = vi.hoisted(() => vi.fn());

vi.mock("react-native", () => ({
  Linking: { openURL },
}));

import { callMessageInfo, callMessageLabelKey } from "./call-message";
import type { BetaMessage } from "./types";
import {
  dialablePhone,
  openWhatsAppCall,
  telUrl,
  whatsappCallPhone,
  whatsappCallUrl,
} from "./whatsapp-call";

function callMessage(
  status: string,
  extra: Record<string, unknown> = {},
): BetaMessage {
  return {
    id: "call-1",
    chat_id: "chat-1",
    sender_id: "15550001111@s.whatsapp.net",
    direction: "incoming",
    kind: "call",
    text: null,
    media: null,
    poll: null,
    status: "delivered",
    raw_metadata: {
      call_id: "CALL-1",
      status,
      is_video: false,
      is_group: false,
      ...extra,
    },
  } as unknown as BetaMessage;
}

function chat(overrides: Record<string, unknown> = {}) {
  return {
    id: "chat-1",
    title: "Anna",
    kind: "direct",
    source: "whatsapp",
    ...overrides,
  } as Parameters<typeof whatsappCallPhone>[0]["chat"];
}

function participant(
  overrides: Partial<ChatParticipant> = {},
): ChatParticipant {
  return {
    id: "15550001111@s.whatsapp.net",
    name: null,
    phone_number: null,
    admin: null,
    ...overrides,
  };
}

function contact(overrides: Partial<Contact> = {}): Contact {
  return {
    id: "15550001111@s.whatsapp.net",
    name: null,
    nickname: null,
    phone_number: null,
    avatar_url: null,
    alias_ids: [],
    ...overrides,
  };
}

describe("dialablePhone", () => {
  it("strips formatting and keeps the digits", () => {
    expect(dialablePhone("+420 776 123 456")).toBe("420776123456");
    expect(dialablePhone("(420) 776-123-456")).toBe("420776123456");
  });

  it("keeps leading zeros instead of dropping them", () => {
    expect(dialablePhone("00420 776 123 456")).toBe("00420776123456");
    expect(dialablePhone("0123456")).toBe("0123456");
  });

  it("rejects strings with fewer than six digits or bare LIDs", () => {
    expect(dialablePhone("12345")).toBeNull();
    expect(dialablePhone("12-345")).toBeNull();
    expect(dialablePhone("123456")).toBe("123456");
    expect(dialablePhone("420602051566")).toBe("420602051566");
    expect(dialablePhone("125413296730353")).toBeNull();
    expect(dialablePhone("28183659290703")).toBeNull();
    expect(dialablePhone("+420∙∙∙∙∙∙∙66")).toBeNull();
  });

  it("rejects empty and non-string input", () => {
    expect(dialablePhone("")).toBeNull();
    expect(dialablePhone("no digits here")).toBeNull();
    expect(dialablePhone(null)).toBeNull();
    expect(dialablePhone(undefined)).toBeNull();
  });
});

describe("call URLs", () => {
  it("builds the wa.me and tel: links from digits", () => {
    expect(whatsappCallUrl("420776123456")).toBe(
      "https://wa.me/420776123456",
    );
    expect(telUrl("420776123456")).toBe("tel:420776123456");
  });
});

describe("openWhatsAppCall", () => {
  beforeEach(() => {
    openURL.mockReset();
  });

  it("does nothing without a dialable number", async () => {
    await expect(openWhatsAppCall("123")).resolves.toBe(false);
    expect(openURL).not.toHaveBeenCalled();
  });

  it("opens wa.me first", async () => {
    openURL.mockResolvedValueOnce(undefined);
    await expect(openWhatsAppCall("+420 776 123 456")).resolves.toBe(true);
    expect(openURL).toHaveBeenCalledTimes(1);
    expect(openURL).toHaveBeenCalledWith("https://wa.me/420776123456");
  });

  it("falls back to the dialer when wa.me cannot open", async () => {
    openURL
      .mockRejectedValueOnce(new Error("no WhatsApp"))
      .mockResolvedValueOnce(undefined);
    await expect(openWhatsAppCall("+420 776 123 456")).resolves.toBe(true);
    expect(openURL.mock.calls.map(([uri]) => uri)).toEqual([
      "https://wa.me/420776123456",
      "tel:420776123456",
    ]);
  });

  it("returns false when both URIs fail", async () => {
    openURL
      .mockRejectedValueOnce(new Error("no WhatsApp"))
      .mockRejectedValueOnce(new Error("no dialer"));
    await expect(openWhatsAppCall("+420 776 123 456")).resolves.toBe(false);
  });
});

describe("call message metadata and labels", () => {
  it("reads status, video and caller number from raw_metadata", () => {
    const info = callMessageInfo(
      callMessage("missed", {
        is_video: true,
        caller_phone_number: "+15550001111",
      }),
    );
    expect(info).toEqual({
      callId: "CALL-1",
      status: "missed",
      isVideo: true,
      isGroup: false,
      callerPhoneNumber: "+15550001111",
    });
  });

  it("maps every status and the video variants to a label key", () => {
    expect(callMessageLabelKey(callMessageInfo(callMessage("missed")))).toBe(
      "call.missed",
    );
    expect(callMessageLabelKey(callMessageInfo(callMessage("declined")))).toBe(
      "call.declined",
    );
    expect(callMessageLabelKey(callMessageInfo(callMessage("answered")))).toBe(
      "call.answered",
    );
    const video = { is_video: true };
    expect(
      callMessageLabelKey(callMessageInfo(callMessage("missed", video))),
    ).toBe("call.videoMissed");
    expect(
      callMessageLabelKey(callMessageInfo(callMessage("declined", video))),
    ).toBe("call.videoDeclined");
    expect(
      callMessageLabelKey(callMessageInfo(callMessage("answered", video))),
    ).toBe("call.videoAnswered");
  });

  it("defaults a missing or unknown status to the neutral label", () => {
    expect(callMessageLabelKey(callMessageInfo(callMessage("weird")))).toBe(
      "call.answered",
    );
    expect(
      callMessageLabelKey(callMessageInfo({ raw_metadata: null })),
    ).toBe("call.answered");
  });
});

describe("whatsappCallPhone", () => {
  it("never offers a call for groups or non-WhatsApp chats", () => {
    expect(
      whatsappCallPhone({
        chat: chat({ kind: "group" }),
        participants: [participant()],
      }),
    ).toBeNull();
    expect(
      whatsappCallPhone({
        chat: chat({ source: "telegram" }),
        participants: [participant()],
      }),
    ).toBeNull();
    expect(whatsappCallPhone({ chat: null })).toBeNull();
  });

  it("reads the number from a phone-number JID participant", () => {
    expect(
      whatsappCallPhone({
        chat: chat(),
        participants: [participant()],
      }),
    ).toBe("+1 (555) 000-1111");
  });

  it("resolves a LID participant through their shared number only", () => {
    expect(
      whatsappCallPhone({
        chat: chat({ title: "Daniel" }),
        participants: [
          participant({
            id: "247570538430587@lid",
            phone_number: "+420606666758",
          }),
        ],
      }),
    ).toBe("+420 606 666 758");
    // The LID itself stored as a phone is not dialable.
    expect(
      whatsappCallPhone({
        chat: chat({ title: "Daniel" }),
        participants: [
          participant({
            id: "247570538430587@lid",
            phone_number: "247570538430587",
          }),
        ],
      }),
    ).toBeNull();
  });

  it("skips outgoing senders and the viewer's own participant row", () => {
    const ownId = "11111111-1111-1111-1111-111111111111";
    expect(
      whatsappCallPhone({
        chat: chat({ title: "Anna" }),
        participants: [
          participant({ id: ownId, phone_number: null }),
          participant({
            id: "247570538430587@lid",
            phone_number: "+420606666758",
          }),
        ],
        messages: [
          {
            ...callMessage("answered"),
            id: "m-own",
            direction: "outgoing",
            kind: "text",
            sender_id: ownId,
          } as BetaMessage,
        ],
      }),
    ).toBe("+420 606 666 758");
  });

  it("falls back to a phone-shaped chat title", () => {
    expect(
      whatsappCallPhone({
        chat: chat({ title: "+15550001111" }),
      }),
    ).toBe("+15550001111");
  });

  it("uses the caller number from a loaded call message", () => {
    expect(
      whatsappCallPhone({
        chat: chat({ title: "Anna" }),
        messages: [
          callMessage("missed", { caller_phone_number: "+420 776 123 456" }),
        ],
      }),
    ).toBe("+420 776 123 456");
  });

  it("resolves an incoming LID sender through the contact book", () => {
    expect(
      whatsappCallPhone({
        chat: chat({ title: "Anna" }),
        messages: [
          {
            ...callMessage("answered"),
            sender_id: "247570538430587@lid",
          } as BetaMessage,
        ],
        contacts: [
          contact({
            id: "247570538430587@lid",
            name: "Anna",
            phone_number: "+420 606 666 758",
          }),
        ],
      }),
    ).toBe("+420 606 666 758");
  });

  it("matches a contact row by chat title when messages have no phone", () => {
    expect(
      whatsappCallPhone({
        chat: chat({ title: "Anna" }),
        contacts: [
          contact({
            id: "anna@lid",
            name: "Anna",
            phone_number: "+420 606 666 758",
          }),
        ],
      }),
    ).toBe("+420 606 666 758");
  });

  it("returns null when nothing yields a dialable number", () => {
    expect(
      whatsappCallPhone({
        chat: chat({ title: "Anna" }),
        participants: [
          participant({ id: "247570538430587@lid", phone_number: null }),
        ],
        messages: [
          {
            ...callMessage("answered"),
            sender_id: "247570538430587@lid",
          } as BetaMessage,
        ],
        contacts: [contact({ id: "247570538430587@lid", name: "Anna" })],
      }),
    ).toBeNull();
  });

  it("never offers a call for a raw LID title or LID-only pseudo-phone", () => {
    const lid = "125413296730353";
    expect(
      whatsappCallPhone({
        chat: chat({ title: lid }),
        contacts: [
          contact({
            id: `${lid}@lid`,
            name: "Jana Maršálová",
            phone_number: lid,
          }),
        ],
      }),
    ).toBeNull();
    expect(
      whatsappCallPhone({
        chat: chat({ title: lid }),
        participants: [
          participant({ id: `${lid}@lid`, phone_number: lid }),
        ],
      }),
    ).toBeNull();
    expect(
      whatsappCallPhone({
        chat: chat({ title: lid }),
        contacts: [
          contact({
            id: `${lid}@lid`,
            name: "Jana Maršálová",
            phone_number: "+420 602 051 566",
          }),
        ],
      }),
    ).toBe("+420 602 051 566");
  });

  it("matches a masked-title chat through remote_id/alias contact and rejects masked phone values", () => {
    const lid = "247570538430587@lid";
    expect(
      whatsappCallPhone({
        chat: chat({ title: "+420∙∙∙∙∙∙∙66", remote_id: lid }),
        contacts: [
          contact({
            id: lid,
            name: "+420∙∙∙∙∙∙∙66",
            phone_number: "+420 602 051 566",
          }),
        ],
      }),
    ).toBe("+420 602 051 566");
    expect(
      whatsappCallPhone({
        chat: chat({ title: "+420∙∙∙∙∙∙∙66" }),
        participants: [
          participant({ id: lid, phone_number: "+420∙∙∙∙∙∙∙66" }),
        ],
        contacts: [
          contact({
            id: lid,
            name: "+420∙∙∙∙∙∙∙66",
            phone_number: "+420 602 051 566",
          }),
        ],
      }),
    ).toBe("+420 602 051 566");
    expect(
      whatsappCallPhone({
        chat: chat({ title: "+420∙∙∙∙∙∙∙66" }),
        participants: [participant({ id: lid, phone_number: "+420∙∙∙∙∙∙∙66" })],
        contacts: [
          contact({
            id: lid,
            name: "+420∙∙∙∙∙∙∙66",
            phone_number: "+420∙∙∙∙∙∙∙66",
          }),
        ],
      }),
    ).toBeNull();
  });
});
