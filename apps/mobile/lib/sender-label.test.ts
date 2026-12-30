//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import type { ChatParticipant } from "@ppipac/contracts";

import type { BetaMessage, ChatSource } from "./types";
import { buildContactDirectory } from "./contact-names";
import {
  hasSenderIdentity,
  isGroupJid,
  isPersonJid,
  participantLabels,
  participantPhones,
  senderKey,
  senderLabel,
  senderPhone,
  senderProfile,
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
  it("returns names only, never a phone dressed up as a name", () => {
    const labels = participantLabels([
      participant({ id: "1@lid", name: "Lucie", phone_number: "+420606666758" }),
      participant({ id: "2@lid", phone_number: "+420606666759" }),
      participant({ id: "3@lid" }),
      participant({ id: "4@lid", name: "+420∙∙∙∙∙∙∙66" }),
      participant({ id: "5@lid", name: "Unknown member" }),
    ]);
    expect(labels.get("1@lid")).toBe("Lucie");
    expect(labels.has("2@lid")).toBe(false);
    expect(labels.has("3@lid")).toBe(false);
    expect(labels.has("4@lid")).toBe(false);
    expect(labels.has("5@lid")).toBe(false);
  });
});

describe("participantPhones", () => {
  it("keeps readable numbers under their own map", () => {
    const phones = participantPhones([
      participant({ id: "1@lid", phone_number: "+420606666758" }),
      participant({ id: "2@lid" }),
      participant({
        id: "247570538430587@lid",
        phone_number: "247570538430587",
      }),
      participant({ id: "4@lid", phone_number: "+420∙∙∙∙∙∙∙66" }),
      participant({ id: "5@lid", phone_number: "125413296730353" }),
      participant({ id: "6@lid", phone_number: "+420●●●●●●●66" }),
    ]);
    expect(phones.get("1@lid")).toBe("+420 606 666 758");
    expect(phones.has("2@lid")).toBe(false);
    expect(phones.has("247570538430587@lid")).toBe(false);
    expect(phones.has("4@lid")).toBe(false);
    expect(phones.has("5@lid")).toBe(false);
    expect(phones.has("6@lid")).toBe(false);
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

  it("shows the stored push name before a member's phone number", () => {
    const phones = participantPhones([
      participant({ id: "127186916925630@lid", phone_number: "+420606666758" }),
    ]);
    expect(
      senderLabel(
        message({
          sender_id: "127186916925630@lid",
          sender_name: "Matyas Forejtek",
        }),
        { ...group, phones },
      ),
    ).toBe("Matyas Forejtek");
  });

  it("falls back to the member's number when no name exists anywhere", () => {
    const phones = participantPhones([
      participant({ id: "127186916925630@lid", phone_number: "+420606666758" }),
    ]);
    expect(
      senderLabel(
        message({ sender_id: "127186916925630@lid", sender_name: null }),
        { ...group, phones },
      ),
    ).toBe("+420 606 666 758");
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

  it("prefers a saved contact/LID alias over a stale push name and masked placeholders", () => {
    const lid = "247570538430587@lid";
    const pn = "420602051566@s.whatsapp.net";
    const directory = buildContactDirectory(
      [
        { id: lid, name: "Jana Maršálová", phone_number: null },
        { id: pn, name: "+420∙∙∙∙∙∙∙66", phone_number: "420602051566" },
      ],
      [{ id: lid, name: "Blbýsek 💀", phone_number: "+420602051566" }],
    );
    const context = {
      ...group,
      names: directory.names,
      phones: directory.phones,
    };
    expect(
      senderLabel(
        message({ sender_id: lid, sender_name: "Blbýsek 💀" }),
        context,
      ),
    ).toBe("Jana Maršálová");
    expect(
      senderLabel(
        message({ sender_id: pn, sender_name: "+420∙∙∙∙∙∙∙66" }),
        context,
      ),
    ).toBe("Jana Maršálová");
  });

  it("rejects masked stored names and falls back to a readable phone or unknown", () => {
    const lid = "247570538430587@lid";
    const directory = buildContactDirectory(
      [
        {
          id: "420602051566@s.whatsapp.net",
          name: "+420∙∙∙∙∙∙∙66",
          phone_number: "420602051566",
        },
      ],
      [{ id: lid, name: "+420∙∙∙∙∙∙∙66", phone_number: "+420 602 051 566" }],
    );
    const context = { ...group, phones: directory.phones };
    expect(
      senderLabel(
        message({ sender_id: lid, sender_name: "+420∙∙∙∙∙∙∙66" }),
        context,
      ),
    ).toBe("+420 602 051 566");
    expect(
      senderLabel(
        message({ sender_id: "999@lid", sender_name: "247570538430587" }),
        context,
      ),
    ).toBe(UNKNOWN_MEMBER);
  });

  it("resolves a direct chat title through the contact map before a masked title", () => {
    const lid = "247570538430587@lid";
    const directory = buildContactDirectory([
      { id: lid, name: "Jana Maršálová" },
    ]);
    expect(
      senderLabel(
        message({ sender_id: lid, sender_name: null }),
        {
          chatTitle: "+420∙∙∙∙∙∙∙66",
          direct: true,
          names: directory.names,
          phones: directory.phones,
        },
      ),
    ).toBe("Jana Maršálová");
    expect(
      senderLabel(
        message({ sender_id: lid, sender_name: null }),
        { chatTitle: "247570538430587", direct: true },
      ),
    ).toBe("Someone");
    expect(
      senderLabel(
        message({
          sender_id: "420602051566@s.whatsapp.net",
          sender_name: null,
        }),
        { chatTitle: "+420∙∙∙∙∙∙∙66", direct: true },
      ),
    ).toBe("+420 602 051 566");
  });
});

describe("senderPhone", () => {
  it("reads the number out of a phone-number JID", () => {
    expect(senderPhone("420776123456@s.whatsapp.net")).toBe(
      "+420 776 123 456",
    );
  });

  it("uses a LID member's shared number", () => {
    expect(
      senderPhone(
        "247570538430587@lid",
        participant({ id: "247570538430587@lid", phone_number: "+420606666758" }),
      ),
    ).toBe("+420 606 666 758");
  });

  it("never prints a LID that a contact row stored as the number", () => {
    expect(
      senderPhone("247570538430587@lid", null, "247570538430587"),
    ).toBeNull();
    expect(
      senderPhone("247570538430587@lid", null, "+420 606 666 758"),
    ).toBe("+420 606 666 758");
  });

  it("never prints a LID echoed as the participant's number either", () => {
    expect(
      senderPhone(
        "247570538430587@lid",
        participant({ id: "247570538430587@lid", phone_number: "247570538430587" }),
      ),
    ).toBeNull();
  });

  it("rejects masked placeholder phones", () => {
    expect(senderPhone("247570538430587@lid", null, "+420∙∙∙∙∙∙∙66")).toBeNull();
    expect(
      senderPhone(
        "247570538430587@lid",
        participant({
          id: "247570538430587@lid",
          phone_number: "+420∙∙∙∙∙∙∙66",
        }),
      ),
    ).toBeNull();
  });
});

describe("senderProfile", () => {
  const base = {
    senderId: "247570538430587@lid",
    senderName: "Daniel Černý",
    chatTitle: "Bachy",
  };

  it("prefers the saved contact name, then the member name", () => {
    expect(
      senderProfile({
        ...base,
        contactName: "Daniel",
        participant: participant({ id: base.senderId, name: "Dan" }),
      }).name,
    ).toBe("Daniel");
    expect(
      senderProfile({
        ...base,
        participant: participant({ id: base.senderId, name: "Dan" }),
      }).name,
    ).toBe("Dan");
  });

  it("falls back to the stored push name and then the number", () => {
    expect(senderProfile(base).name).toBe("Daniel Černý");
    expect(
      senderProfile({
        ...base,
        senderName: null,
        participant: participant({ id: base.senderId, phone_number: "+420606666758" }),
      }).name,
    ).toBe("+420 606 666 758");
  });

  it("stays honest when a LID shared nothing", () => {
    const profile = senderProfile({ ...base, senderId: "247570538430587@lid", senderName: null });
    expect(profile.name).toBe(UNKNOWN_MEMBER);
    expect(profile.phone).toBeNull();
  });

  it("never repeats the group title as the person's name", () => {
    expect(senderProfile({ ...base, senderName: "Bachy" }).name).toBe(
      UNKNOWN_MEMBER,
    );
  });

  it("carries the admin role from the member list", () => {
    expect(
      senderProfile({
        ...base,
        participant: participant({ id: base.senderId, admin: "admin" }),
      }).admin,
    ).toBe("admin");
  });

  it("rejects masked/placeholder contact, member and push names at each step", () => {
    const masked = "+420∙∙∙∙∙∙∙66";
    expect(
      senderProfile({
        ...base,
        contactName: masked,
        participant: participant({ id: base.senderId, name: masked }),
        senderName: "Blbýsek 💀",
      }).name,
    ).toBe("Blbýsek 💀");
    expect(
      senderProfile({
        ...base,
        contactName: "Jana Maršálová",
        participant: participant({ id: base.senderId, name: "Blbýsek 💀" }),
        senderName: "Blbýsek 💀",
      }).name,
    ).toBe("Jana Maršálová");
    expect(
      senderProfile({
        ...base,
        contactName: masked,
        participant: participant({ id: base.senderId, name: masked }),
        senderName: masked,
        contactPhone: "+420 602 051 566",
      }).name,
    ).toBe("+420 602 051 566");
    expect(
      senderProfile({
        ...base,
        senderId: "247570538430587@lid",
        senderName: "247570538430587",
        contactName: masked,
        contactPhone: "+420∙∙∙∙∙∙∙66",
      }),
    ).toMatchObject({ name: UNKNOWN_MEMBER, phone: null });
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

  it("accepts numeric Instagram sender ids for photo-capable sources", () => {
    const ig = message({
      sender_id: "47253226445",
      sender_name: null,
      source: "instagram",
    });
    expect(hasSenderIdentity(ig, "instagram")).toBe(true);
    expect(hasSenderIdentity(ig)).toBe(true);
    expect(
      hasSenderIdentity({ ...ig, sender_id: "47404666609" }, "instagram"),
    ).toBe(true);
    expect(
      hasSenderIdentity({ ...ig, direction: "outgoing" }, "instagram"),
    ).toBe(false);
  });

  it("keeps WhatsApp JIDs and rejects numeric ids from other sources", () => {
    expect(
      hasSenderIdentity(
        message({ sender_id: "420776123456@s.whatsapp.net" }),
        "whatsapp",
      ),
    ).toBe(true);
    expect(
      hasSenderIdentity(
        message({ sender_id: "247570538430587@lid" }),
        "whatsapp",
      ),
    ).toBe(true);
    const numeric = message({ sender_id: "47253226445", sender_name: null });
    const blockedSources: Array<ChatSource | null | undefined> = [
      "whatsapp",
      "telegram",
      "facebook",
      "snapchat",
      "sms",
      "local",
      "system" as ChatSource,
      null,
      undefined,
    ];
    for (const source of blockedSources) {
      expect(hasSenderIdentity(numeric, source), String(source)).toBe(false);
    }
    expect(hasSenderIdentity(message({ sender_id: "" }), "instagram")).toBe(
      false,
    );
    expect(hasSenderIdentity(message({ sender_id: "123@g.us" }), "instagram")).toBe(
      false,
    );
  });
});
