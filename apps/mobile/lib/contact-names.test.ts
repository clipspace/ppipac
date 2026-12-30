import { describe, expect, it } from "vitest";

import {
  buildContactDirectory,
  contactDisplayName,
  contactForChat,
  identityLookupKeys,
  isBareLidPhone,
  isMaskedPlaceholder,
  isPlaceholderName,
  lookupIdentityMap,
  looksLikeOpaqueHandle,
  mergeContactList,
  participantDisplayName,
  phoneFromIdentity,
  resolveChatTitle,
  senderDisplayName,
  validDisplayName,
  validPhoneNumber,
  validPhoneNumberForIdentity,
} from "./contact-names";

const LID = "247570538430587@lid";
const PN = "420602051566@s.whatsapp.net";
const PHONE = "+420 602 051 566";
const DIGITS = "420602051566";

function contact(overrides: Record<string, unknown>) {
  return {
    id: "contact-1",
    name: null,
    nickname: null,
    phone_number: null,
    ...overrides,
  };
}

describe("validDisplayName", () => {
  it("rejects masked phones, raw phones, JIDs, UUIDs, emails and fallbacks", () => {
    for (const bad of [
      "",
      "   ",
      "+420∙∙∙∙∙∙∙66",
      "+420•••••••66",
      "+420******66",
      "+420●●●●●●●66",
      "+420▪▪▪▪▪▪▪66",
      "+420………66",
      "***",
      "+420 602 051 566",
      "420602051566",
      "+420602051566",
      "247570538430587@lid",
      "420602051566@s.whatsapp.net",
      "120363041208266147@g.us",
      "123@newsletter",
      "status@broadcast",
      "12345678-1234-1234-1234-123456789012",
      "anna@example.com",
      "Unknown",
      "Unknown member",
      "Someone",
      "Neznámý člen",
      "Někdo",
      "User",
      "Contact",
      "Contact Name",
      "WhatsApp",
      "WhatsApp User",
      "No Name",
      "null",
      "undefined",
      "None",
      "N/A",
      "NA",
      "Pending",
      "Deleted",
      ".",
      "-",
      "!",
      "?",
      "_ ",
      "d5ifzkzfxtjnzas5yrrzslrzs",
      "anna123456789",
    ]) {
      expect(validDisplayName(bad), bad).toBeNull();
    }
    expect(looksLikeOpaqueHandle("d5ifzkzfxtjnzas5yrrzslrzs")).toBe(true);
    expect(looksLikeOpaqueHandle("Wookie <3")).toBe(false);
    expect(looksLikeOpaqueHandle("Marihuana")).toBe(false);
  });

  it("keeps real names with diacritics, digits, emoji and placeholder substrings", () => {
    expect(validDisplayName("Jakub Sixta")).toBe("Jakub Sixta");
    expect(validDisplayName("Jana Maršálová")).toBe("Jana Maršálová");
    expect(validDisplayName("Blbýsek 💀")).toBe("Blbýsek 💀");
    expect(validDisplayName("Marihuana")).toBe("Marihuana");
    expect(validDisplayName("  Anna 2  ")).toBe("Anna 2");
    expect(validDisplayName("anna_123")).toBe("anna_123");
    expect(validDisplayName("Contact Support")).toBe("Contact Support");
    expect(validDisplayName("User Name")).toBe("User Name");
    expect(validDisplayName("WhatsApp Support")).toBe("WhatsApp Support");
    expect(validDisplayName("Unknown Soldier")).toBe("Unknown Soldier");
  });

  it("keeps emoji-only and symbol participant names", () => {
    expect(validDisplayName("🥔")).toBe("🥔");
    expect(validDisplayName("🌸")).toBe("🌸");
    expect(validDisplayName("🎉")).toBe("🎉");
    expect(validDisplayName("💀💀")).toBe("💀💀");
    expect(validDisplayName("❤️")).toBe("❤️");
  });

  it("flags placeholders explicitly", () => {
    expect(isMaskedPlaceholder("+420∙∙∙∙∙∙∙66")).toBe(true);
    expect(isMaskedPlaceholder("+420●●●●66")).toBe(true);
    expect(isMaskedPlaceholder("+420▪▪▪▪66")).toBe(true);
    expect(isMaskedPlaceholder("+420……66")).toBe(true);
    expect(isMaskedPlaceholder("Jana")).toBe(false);
    expect(isPlaceholderName("+420∙∙∙∙∙∙∙66")).toBe(true);
    expect(isPlaceholderName("Jana")).toBe(false);
  });
});

describe("validPhoneNumber and identity helpers", () => {
  it("formats real phones and rejects masked, bare LID or malformed values", () => {
    const lid = "125413296730353";
    expect(validPhoneNumber("+420 602 051 566")).toBe(PHONE);
    expect(validPhoneNumber("420602051566")).toBe(PHONE);
    expect(validPhoneNumber("+420∙∙∙∙∙∙∙66")).toBeNull();
    expect(validPhoneNumber("125413296730353")).toBeNull();
    expect(validPhoneNumber("28183659290703")).toBeNull();
    expect(validPhoneNumber("+420●▪…66")).toBeNull();
    expect(isBareLidPhone(lid)).toBe(true);
    expect(isBareLidPhone("420602051566")).toBe(false);
    expect(isBareLidPhone("+420602051566")).toBe(false);
    expect(validPhoneNumberForIdentity(`${lid}@lid`, lid)).toBeNull();
    expect(
      validPhoneNumberForIdentity("247570538430587@lid", "247570538430587"),
    ).toBeNull();
    expect(validPhoneNumberForIdentity("247570538430587@lid", PHONE)).toBe(
      PHONE,
    );
    expect(validPhoneNumber("12345")).toBeNull();
    expect(validPhoneNumber("call me")).toBeNull();
    expect(phoneFromIdentity("420602051566@s.whatsapp.net")).toBe(PHONE);
    expect(phoneFromIdentity("247570538430587@lid")).toBeNull();
    expect(phoneFromIdentity(lid)).toBeNull();
    expect(phoneFromIdentity("420602051566")).toBe(PHONE);
  });

  it("resolves a sender through the contact map before push name/phone", () => {
    const directory = buildContactDirectory([
      { id: LID, name: "Jana Maršálová" },
      { id: PN, name: "+420∙∙∙∙∙∙∙66", phone_number: PHONE },
    ]);
    expect(senderDisplayName(LID, "Blbýsek 💀", directory)).toBe(
      "Jana Maršálová",
    );
    expect(senderDisplayName("420602051566@s.whatsapp.net", "+420∙∙∙∙∙66")).toBe(
      PHONE,
    );
    expect(senderDisplayName(LID, "125413296730353")).toBeNull();
  });

  it("matches only phone-like identities by digits, never usernames", () => {
    expect(identityLookupKeys("420602051566@s.whatsapp.net")).toContain(DIGITS);
    expect(identityLookupKeys("247570538430587@lid")).toContain(
      "247570538430587",
    );
    expect(identityLookupKeys("anna123456@lid")).not.toContain("123456");
    const map = new Map([[DIGITS, "Jana"]]);
    expect(lookupIdentityMap(map, PHONE)).toBe("Jana");
    expect(lookupIdentityMap(map, "anna123456@lid")).toBeUndefined();
  });
});

describe("buildContactDirectory", () => {
  it("merges LID/PN/phone aliases and prefers the valid LID alias over a masked PN row and push name", () => {
    const directory = buildContactDirectory(
      [
        contact({
          id: PN,
          name: "+420∙∙∙∙∙∙∙66",
          phone_number: DIGITS,
        }),
        contact({
          id: LID,
          name: "Jana Maršálová",
          phone_number: "247570538430587",
        }),
      ],
      [
        {
          id: LID,
          name: "Blbýsek 💀",
          phone_number: "+420 602 051 566",
        },
      ],
    );
    expect(directory.nameFor(PN)).toBe("Jana Maršálová");
    expect(directory.nameFor(LID)).toBe("Jana Maršálová");
    expect(directory.nameFor(PHONE)).toBe("Jana Maršálová");
    expect(directory.nameFor(DIGITS)).toBe("Jana Maršálová");
    expect(directory.phoneFor(LID)).toBe(PHONE);
    expect(directory.phoneFor(PN)).toBe(PHONE);
    expect(directory.contactFor(PN)).not.toBeNull();
  });

  it("keeps an emoji-only participant name for a numeric Instagram sender", () => {
    const directory = buildContactDirectory(
      [],
      [
        { id: "47404666609", name: "🥔" },
        { id: "57695930084", name: "Terka" },
      ],
    );
    expect(directory.nameFor("47404666609")).toBe("🥔");
    expect(directory.nameFor("57695930084")).toBe("Terka");
  });

  it("prefers a saved phone-number contact name over a LID alias name", () => {
    const directory = buildContactDirectory([
      contact({ id: LID, name: "LID Alias", phone_number: PHONE }),
      contact({
        id: PN,
        name: "Saved Contact",
        phone_number: PHONE,
      }),
    ]);
    expect(directory.nameFor(LID)).toBe("Saved Contact");
    expect(directory.nameFor(PN)).toBe("Saved Contact");
  });

  it("follows explicit bridge aliases when the API exposes them", () => {
    const directory = buildContactDirectory([
      contact({ id: LID, name: "LID Alias" }),
      contact({
        id: PN,
        name: "+420∙∙∙∙∙∙∙66",
        aliases: [LID],
      }),
    ]);
    expect(directory.nameFor(PN)).toBe("LID Alias");
    expect(directory.nameFor("420602051566")).toBe("LID Alias");
  });

  it("resolves a raw LID sender to the PN contact with alias_ids and phone", () => {
    const directory = buildContactDirectory([
      contact({
        id: PN,
        name: "Wookie <3",
        phone_number: PHONE,
        alias_ids: [LID],
      }),
    ]);
    expect(directory.nameFor(LID)).toBe("Wookie <3");
    expect(directory.phoneFor(LID)).toBe(PHONE);
    expect(directory.contactFor(LID)?.id).toBe(PN);
    expect(senderDisplayName(LID, "Damian Losos", directory)).toBe("Wookie <3");
    expect(senderDisplayName(LID, "d5ifzkzfxtjnzas5yrrzslrzs", directory)).toBe(
      "Wookie <3",
    );
    // Without a contact alias, an opaque token is never shown as a name.
    expect(
      senderDisplayName(LID, "d5ifzkzfxtjnzas5yrrzslrzs"),
    ).toBeNull();
  });

  it("merges contact.updated and sync deltas by id without dropping others", () => {
    const existing = [
      contact({ id: LID, name: "Old" }),
      contact({ id: PN, name: "Other", alias_ids: [] }),
    ];
    const merged = mergeContactList(existing, [
      contact({ id: LID, name: "Wookie <3", alias_ids: [PN] }),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.find((item) => item.id === LID)).toMatchObject({
      name: "Wookie <3",
      alias_ids: [PN],
    });
    expect(merged.find((item) => item.id === PN)?.name).toBe("Other");
  });

  it("uses a valid nickname when the primary name is missing or masked", () => {
    const directory = buildContactDirectory([
      contact({ id: "1@lid", name: "+420∙∙∙∙∙∙∙66", nickname: "Miki" }),
    ]);
    expect(directory.nameFor("1@lid")).toBe("Miki");
    expect(contactDisplayName(contact({ id: "1@lid", nickname: "Miki" }))).toBe(
      "Miki",
    );
    expect(
      contactDisplayName(contact({ id: "1@lid", nickname: "+420•••••••66" })),
    ).toBeNull();
  });

  it("never dresses a LID echoed as a phone number up as dialable", () => {
    const directory = buildContactDirectory([
      contact({ id: LID, name: "Jana", phone_number: "247570538430587" }),
    ]);
    expect(directory.nameFor(LID)).toBe("Jana");
    expect(directory.phoneFor(LID)).toBeNull();
  });

  it("resolves the chat contact by remote_id/phone, never by title equality", () => {
    const contacts = [
      contact({
        id: "420111111111@s.whatsapp.net",
        name: "Anna",
        phone_number: "420111111111",
      }),
      contact({
        id: "420222222222@s.whatsapp.net",
        name: "Anna",
        phone_number: "420222222222",
      }),
    ];
    const directory = buildContactDirectory(contacts);
    expect(
      contactForChat(
        {
          id: "chat-1",
          kind: "direct",
          source: "whatsapp",
          title: "Anna",
          remote_id: "420222222222@s.whatsapp.net",
        },
        directory,
      )?.id,
    ).toBe("420222222222@s.whatsapp.net");
    expect(
      contactForChat(
        {
          id: "chat-2",
          kind: "direct",
          source: "whatsapp",
          title: "+420222222222",
        },
        directory,
      )?.id,
    ).toBe("420222222222@s.whatsapp.net");
  });
});

describe("resolveChatTitle", () => {
  const directory = buildContactDirectory(
    [
      contact({ id: PN, name: "+420∙∙∙∙∙∙∙66", phone_number: DIGITS }),
      contact({ id: LID, name: "Jana Maršálová" }),
    ],
    [{ id: LID, name: "Blbýsek 💀", phone_number: PHONE }],
  );

  it("replaces a masked direct title with the saved contact or LID alias name", () => {
    expect(
      resolveChatTitle(
        {
          id: "c1",
          kind: "direct",
          source: "whatsapp",
          title: "+420∙∙∙∙∙∙∙66",
          remote_id: LID,
        },
        directory,
      ),
    ).toBe("Jana Maršálová");
    expect(
      resolveChatTitle(
        {
          id: "c2",
          kind: "direct",
          source: "whatsapp",
          title: "247570538430587",
        },
        directory,
      ),
    ).toBe("Jana Maršálová");
  });

  it("falls back to a formatted phone or neutral null instead of masked glyphs/raw LIDs", () => {
    expect(
      resolveChatTitle(
        {
          id: "c1",
          kind: "direct",
          source: "whatsapp",
          title: "+420∙∙∙∙∙∙∙66",
          remote_id: PN,
        },
        buildContactDirectory(),
      ),
    ).toBe(PHONE);
    expect(
      resolveChatTitle(
        {
          id: "c1",
          kind: "direct",
          source: "whatsapp",
          title: "247570538430587",
          remote_id: LID,
        },
        buildContactDirectory(),
      ),
    ).toBeNull();
    expect(
      resolveChatTitle(
        {
          id: "c1",
          kind: "direct",
          source: "whatsapp",
          title: "Blbýsek 💀",
        },
        buildContactDirectory(),
      ),
    ).toBe("Blbýsek 💀");
  });

  it("keeps group subjects and hides placeholder group titles", () => {
    expect(
      resolveChatTitle(
        { id: "g1", kind: "group", source: "whatsapp", title: "Rodina" },
        directory,
      ),
    ).toBe("Rodina");
    expect(
      resolveChatTitle(
        {
          id: "g2",
          kind: "group",
          source: "whatsapp",
          title: "+420∙∙∙∙∙∙∙66",
        },
        directory,
      ),
    ).toBeNull();
  });

  it("keeps the SMS address-book overlay", () => {
    expect(
      resolveChatTitle(
        {
          id: "s1",
          kind: "direct",
          source: "sms",
          title: "+420 777 123 456",
          remote_id: "+420777123456",
        },
        buildContactDirectory(),
        [{ name: "Anna", phoneDigits: "420777123456" }],
      ),
    ).toBe("Anna");
    expect(
      resolveChatTitle(
        {
          id: "s2",
          kind: "direct",
          source: "sms",
          title: "+420∙∙∙∙∙∙∙66",
        },
        buildContactDirectory(),
      ),
    ).toBeNull();
  });
});

describe("participantDisplayName", () => {
  const directory = buildContactDirectory(
    [contact({ id: LID, name: "Jana Maršálová" })],
    [{ id: LID, name: "Blbýsek 💀", phone_number: PHONE }],
  );

  it("resolves a member through the contact directory with a neutral fallback", () => {
    expect(
      participantDisplayName(
        { id: LID, name: "Blbýsek 💀", phone_number: PHONE },
        directory,
      ),
    ).toBe("Jana Maršálová");
    expect(
      participantDisplayName(
        { id: "x@lid", name: "+420∙∙∙∙∙∙∙66", phone_number: PHONE },
        undefined,
      ),
    ).toBe(PHONE);
    expect(
      participantDisplayName(
        {
          id: LID,
          name: "+420∙∙∙∙∙∙∙66",
          phone_number: "247570538430587",
        },
        undefined,
      ),
    ).toBe("Unknown member");
    expect(
      participantDisplayName(
        { id: "x@lid", name: "Unknown", phone_number: null },
        undefined,
      ),
    ).toBe("Unknown member");
  });
});
