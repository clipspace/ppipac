//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import type { ChatParticipant } from "@ppipac/contracts";

import type { BetaMessage } from "./types";
import {
  hasSenderIdentity,
  isGroupJid,
  isPersonJid,
  participantLabels,
  senderKey,
  senderLabel,
  UNKNOWN_MEMBER,
} from "./sender-label";

function message(overrides: Partial<BetaMessage> = {}): BetaMessage {
  return {
    id: "m1",
    chat_id: "c1",
    sender_id: "120363041208266147@g.us",
    sender_name: "Bachy",
    timestamp: "2026-12-14T14:00:00.000Z",
    direction: "incoming",
    kind: "text",
    status: "delivered",
    text: "ahoj",
    media: null,
    poll: null,
    reactions: [],
    ...overrides,
  } as BetaMessage;
}

function participant(overrides: Partial<ChatParticipant>): ChatParticipant {
  return {
    id: "1@lid",
    name: null,
    phone_number: null,
    admin: null,
    ...overrides,
  };
}

describe("jid helpers", () => {
  it("never mistakes a group for a person", () => {
    expect(isGroupJid("120363041208266147@g.us")).toBe(true);
    expect(isGroupJid("123@newsletter")).toBe(true);
    expect(isPersonJid("120363041208266147@g.us")).toBe(false);
    expect(isPersonJid("247570538430587@lid")).toBe(true);
    expect(isPersonJid("420776123456@s.whatsapp.net")).toBe(true);
  });
});

describe("participantLabels", () => {
  it("prefers the member name and falls back to a readable phone", () => {
    const labels = participantLabels([
      participant({ id: "1@lid", name: "Lucie", phone_number: "+420606666758" }),
      participant({ id: "2@lid", phone_number: "+420606666759" }),
      participant({ id: "3@lid" }),
    ]);
    expect(labels.get("1@lid")).toBe("Lucie");
    expect(labels.get("2@lid")).toBe("+420 606 666 759");
    expect(labels.has("3@lid")).toBe(false);
  });
});

describe("senderLabel", () => {
  const group = { chatTitle: "Bachy", direct: false };

  it("keeps a real name that differs from the group title", () => {
    expect(
      senderLabel(
        message({ sender_id: "247570538430587@lid", sender_name: "Lucie Šoltová" }),
        group,
      ),
    ).toBe("Lucie Šoltová");
  });

  it("never prints the group title as the author of a group message", () => {
    expect(senderLabel(message(), group)).toBe(UNKNOWN_MEMBER);
  });

  it("resolves the member from group metadata before giving up", () => {
    const names = participantLabels([
      participant({ id: "127186916925630@lid", name: "Honza" }),
    ]);
    expect(
      senderLabel(
        message({
          sender_id: "127186916925630@lid",
          sender_name: "Bachy",
        }),
        { ...group, names },
      ),
    ).toBe("Honza");
  });

  it("still labels a 1:1 chat with the chat title", () => {
    expect(
      senderLabel(
        message({
          sender_id: "420776123456@s.whatsapp.net",
          sender_name: null,
        }),
        { chatTitle: "Jášulka", direct: true },
      ),
    ).toBe("Jášulka");
  });

  it("says You for our own bubbles", () => {
    expect(
      senderLabel(message({ direction: "outgoing", sender_id: "me" }), group),
    ).toBe("You");
  });
});

describe("senderKey", () => {
  it("splits rows that share a group sender id but name different people", () => {
    const context = { chatTitle: "Bachy", direct: false };
    const a = senderKey(
      message({ sender_id: "120363041208266147@g.us", sender_name: "Honza" }),
      context,
    );
    const b = senderKey(
      message({ sender_id: "120363041208266147@g.us", sender_name: "Lucie" }),
      context,
    );
    expect(a).not.toBe(b);
  });

  it("keys a 1:1 chat by the stored sender", () => {
    const context = { chatTitle: "Anna", direct: true };
    expect(
      senderKey(message({ sender_id: "420776123456@s.whatsapp.net" }), context),
    ).toBe("420776123456@s.whatsapp.net");
  });
});

describe("hasSenderIdentity", () => {
  it("refuses to draw a group picture as somebody's avatar", () => {
    expect(hasSenderIdentity(message())).toBe(false);
    expect(hasSenderIdentity(message({ direction: "outgoing" }))).toBe(false);
    expect(
      hasSenderIdentity(message({ sender_id: "247570538430587@lid" })),
    ).toBe(true);
  });
});
