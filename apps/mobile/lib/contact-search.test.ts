import { describe, expect, it } from "vitest";

import {
  chatMatchesQuery,
  contactMatchesQuery,
  filterChatsByQuery,
  normalizePhoneDigits,
  phoneQueryDigits,
  type ChatLike,
  type ContactLike,
  type DeviceContactLike,
} from "./contact-search";
import type { ChatRow } from "./types";

function chat(overrides: Partial<ChatLike> = {}): ChatLike {
  return {
    id: "chat-1",
    title: "Project Alpha",
    muted: false,
    ...overrides,
  };
}

function contact(
  overrides: Partial<ContactLike> & Pick<ContactLike, "id">,
): ContactLike {
  return {
    name: null,
    nickname: null,
    phone_number: null,
    ...overrides,
  };
}

function row(
  overrides: Partial<ChatRow["chat"]> = {},
  lastMessageText: string | null = null,
): ChatRow {
  const base = chat();
  return {
    chat: {
      ...base,
      kind: "direct",
      avatar_url: null,
      last_message_at: null,
      unread_count: 0,
      archived: false,
      muted: false,
      source: "whatsapp",
      last_message_preview: null,
      ...overrides,
    } as ChatRow["chat"],
    last_message:
      lastMessageText === null
        ? null
        : ({
            id: "m1",
            text: lastMessageText,
          } as unknown as NonNullable<ChatRow["last_message"]>),
  };
}

const marie = contact({
  id: "marie@lid",
  name: "Marie Nováková",
  nickname: "Mamka",
  phone_number: "+420 777 123 456",
});

describe("normalization helpers", () => {
  it("strips non-digits and requires at least four phone query digits", () => {
    expect(normalizePhoneDigits("+420 777-123 456")).toBe("420777123456");
    expect(phoneQueryDigits(" +420 (777) 123-456 ")).toBe("420777123456");
    expect(phoneQueryDigits("777 123")).toBe("777123");
    expect(phoneQueryDigits("123")).toBe("");
    expect(phoneQueryDigits("Marie 777")).toBe("");
    expect(normalizePhoneDigits(null)).toBe("");
  });
});

describe("contact search", () => {
  it("matches chat titles case-insensitively and keeps all chats for blank queries", () => {
    const rows = [
      chat({ id: "1", title: "Taekwon Club" }),
      chat({ id: "2", title: "Mom" }),
    ];
    expect(chatMatchesQuery(rows[0]!, "TAEKWON")).toBe(true);
    expect(chatMatchesQuery(rows[1]!, "  mom  ")).toBe(true);
    expect(chatMatchesQuery(rows[1]!, "   ")).toBe(true);
    expect(filterChatsByQuery(rows, "")).toEqual(rows);
    expect(filterChatsByQuery(rows, "   ")).not.toBe(rows);
    expect(filterChatsByQuery(rows, "zzz")).toEqual([]);
  });

  it("matches phone formats via normalized digits (+420, spaces, dashes, parens)", () => {
    const target = chat({
      id: "chat-marie",
      title: "Marie Nováková",
      remote_id: "marie@lid",
    });
    const opts = { contacts: [marie] };
    for (const query of [
      "+420 777 123 456",
      "+420777123456",
      "777 123 456",
      "+420-777-123-456",
      "(420) 777 123 456",
      "777 123",
      "777123",
      "1234",
    ]) {
      expect(chatMatchesQuery(target, query, opts), query).toBe(true);
    }
    expect(chatMatchesQuery(target, "123", opts)).toBe(false);
    expect(chatMatchesQuery(target, "456", opts)).toBe(false);
    expect(chatMatchesQuery(target, "999", opts)).toBe(false);
  });

  it("matches usernames, JIDs and remote ids including their digits part", () => {
    const usernameChat = chat({
      id: "uid-1",
      title: "Project Alpha",
      username: "@taekwon_master",
    });
    expect(chatMatchesQuery(usernameChat, "@taekwon")).toBe(true);
    expect(chatMatchesQuery(usernameChat, "TAEKWON_MASTER")).toBe(true);

    const jidChat = chat({
      id: "uid-2",
      title: "Project Alpha",
      remote_id: "420777123456@s.whatsapp.net",
    });
    expect(chatMatchesQuery(jidChat, "420777123456@")).toBe(true);
    expect(chatMatchesQuery(jidChat, "777123")).toBe(true);
    expect(chatMatchesQuery(jidChat, "777 123")).toBe(true);
    expect(chatMatchesQuery(jidChat, "123456@s.whatsapp")).toBe(true);
    expect(chatMatchesQuery(jidChat, "lid")).toBe(false);
  });

  it("matches titles, contacts and previews without diacritics", () => {
    const target = chat({ id: "diacritic", title: "Jáchym Šolta" });
    expect(chatMatchesQuery(target, "Jachym Solta")).toBe(true);
    expect(chatMatchesQuery(target, "  jachym  ")).toBe(true);
    expect(chatMatchesQuery(target, "ŠOLTA")).toBe(true);
    expect(
      chatMatchesQuery(chat({ id: "pl", title: "Łódź" }), "lodz"),
    ).toBe(true);
    expect(
      chatMatchesQuery(chat({ id: "de", title: "Straße" }), "strasse"),
    ).toBe(true);
    expect(contactMatchesQuery(marie, "Marie Novakova")).toBe(true);
    expect(
      chatMatchesQuery(
        chat({
          id: "preview",
          title: "Quiet",
          last_message_preview: "Zítra na Černém mostě",
        }),
        "cernem moste",
      ),
    ).toBe(true);
  });

  it("never matches connected account display names or source labels", () => {
    const igChat = {
      ...chat({
        id: "ig-chat",
        title: "Some Person",
        username: "@person",
        account_id: "account-ig",
        source: "instagram",
      }),
      account_display_name: "Jáchym Šolta",
    };
    expect(chatMatchesQuery(igChat, "Jáchym Šolta")).toBe(false);
    expect(chatMatchesQuery(igChat, "Jachym Solta")).toBe(false);
    expect(chatMatchesQuery(igChat, "instagram")).toBe(false);
    expect(chatMatchesQuery(igChat, "account-ig")).toBe(false);
    expect(chatMatchesQuery(igChat, "Some Person")).toBe(true);
    expect(chatMatchesQuery(igChat, "@person")).toBe(true);
    expect(filterChatsByQuery([igChat], "Jáchym Šolta")).toEqual([]);
    expect(filterChatsByQuery([igChat], "some person")).toEqual([igChat]);
  });

  it("matches a linked contact's name, nickname and phone number", () => {
    const target = chat({
      id: "chat-1",
      title: "Project Alpha",
      remote_id: "marie@lid",
    });
    const opts = { contacts: [marie] };
    expect(chatMatchesQuery(target, "NOV", opts)).toBe(true);
    expect(chatMatchesQuery(target, "nováková", opts)).toBe(true);
    expect(chatMatchesQuery(target, "mamka", opts)).toBe(true);
    expect(chatMatchesQuery(target, "+420 777", opts)).toBe(true);
    expect(chatMatchesQuery(target, "marie@lid", opts)).toBe(true);

    const unrelated = contact({
      id: "other@lid",
      name: "Someone Else",
      phone_number: "+420 111 222 333",
    });
    expect(
      chatMatchesQuery(target, "else", { contacts: [unrelated] }),
    ).toBe(false);
  });

  it("matches local prefs labels and nickname passed directly or by chat", () => {
    const target = chat({ id: "chat-1", title: "Project Alpha" });
    expect(chatMatchesQuery(target, "family", { labels: ["Family"] })).toBe(
      true,
    );
    expect(chatMatchesQuery(target, "mum", { nickname: "Mum" })).toBe(true);
    expect(
      chatMatchesQuery(target, "inner", {
        prefs: { "chat-1": { nickname: "Inner Circle", labels: ["VIP"] } },
      }),
    ).toBe(true);
    expect(
      chatMatchesQuery(target, "vip", {
        prefs: { "chat-1": { nickname: "Inner Circle", labels: ["VIP"] } },
      }),
    ).toBe(true);
    expect(
      chatMatchesQuery(target, "work", {
        prefs: (c) => (c.id === "chat-1" ? { labels: ["Work"] } : undefined),
      }),
    ).toBe(true);
    expect(
      chatMatchesQuery(chat({ labels: ["Bridge Labels"] }), "bridge"),
    ).toBe(true);
  });

  it("matches device-contact saved names from a list or lookup fn", () => {
    const target = chat({
      id: "chat-marie",
      title: "Project Alpha",
      remote_id: "marie@lid",
    });
    const base = { contacts: [marie] };
    const saved: DeviceContactLike = {
      name: "Saved Phone Marie",
      phoneDigits: "420777123456",
    };
    expect(
      chatMatchesQuery(target, "saved phone", {
        ...base,
        deviceContacts: [saved],
      }),
    ).toBe(true);
    expect(
      chatMatchesQuery(target, "address book", {
        ...base,
        lookupDeviceContactName: (digits) =>
          digits === "420777123456" ? "Address Book Marie" : null,
      }),
    ).toBe(true);
    expect(
      chatMatchesQuery(target, "nobody", {
        ...base,
        deviceContacts: [
          { name: "Nobody", phoneDigits: "420999888777" },
        ],
        lookupDeviceContactName: () => null,
      }),
    ).toBe(false);
  });

  it("searches previews only for unmuted chats and never the muted flag", () => {
    const unmuted = row({ title: "Quiet Chat", muted: false }, "Secret lunch");
    expect(chatMatchesQuery(unmuted, "lunch")).toBe(true);
    expect(
      chatMatchesQuery(unmuted, "lunch", { includePreview: false }),
    ).toBe(false);

    const muted = row(
      {
        title: "Quiet Chat",
        muted: true,
        last_message_preview: "Secret lunch",
      },
      "Secret dinner",
    );
    expect(chatMatchesQuery(muted, "lunch")).toBe(false);
    expect(chatMatchesQuery(muted, "dinner")).toBe(false);
    expect(chatMatchesQuery(muted, "secret")).toBe(false);
    expect(chatMatchesQuery(muted, "muted")).toBe(false);
    expect(filterChatsByQuery([unmuted, muted], "secret")).toEqual([unmuted]);
  });

  it("filters chats in order and matches contact records directly", () => {
    const rows = [
      chat({ id: "1", title: "Taekwon Club" }),
      chat({ id: "2", title: "Mom" }),
      chat({ id: "3", title: "Taekwon Master" }),
    ];
    expect(filterChatsByQuery(rows, "taekwon").map((c) => c.id)).toEqual([
      "1",
      "3",
    ]);
    expect(contactMatchesQuery(marie, "NOVÁK")).toBe(true);
    expect(contactMatchesQuery(marie, "777 123")).toBe(true);
    expect(contactMatchesQuery(marie, "123")).toBe(false);
    expect(
      contactMatchesQuery(marie, "phone", {
        deviceContacts: [{ name: "Phone Marie", phoneDigits: "420777123456" }],
      }),
    ).toBe(true);
  });
});
