import { describe, expect, it } from "vitest";
import type { Chat } from "@ppipac/contracts";

import { chatMatchesInboxQuery, foldSearchText } from "@/lib/chat-search";

function chat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: "10000000-0000-4000-8000-000000000001",
    title: "Alice",
    kind: "direct",
    avatar_url: null,
    last_message_at: "2026-12-02T12:00:00.000Z",
    unread_count: 0,
    archived: false,
    muted: false,
    source: "whatsapp",
    account_id: null,
    last_message_preview: null,
    ...overrides,
  } as Chat;
}

describe("foldSearchText", () => {
  it("folds case and Czech/Slavic diacritics", () => {
    expect(foldSearchText("Jáchym Šolta")).toBe("jachym solta");
    expect(foldSearchText("Český Krumlov")).toBe("cesky krumlov");
    expect(foldSearchText("Řeřicha, Žluťoučký kůň")).toBe(
      "rericha, zlutoucky kun",
    );
    expect(foldSearchText("Łódź")).toBe("lodz");
    expect(foldSearchText("Đorđe")).toBe("dorde");
    expect(foldSearchText("Straße Ægir Øyvind")).toBe(
      "strasse aegir oyvind",
    );
  });
});

describe("inbox chat search", () => {
  it("matches titles and previews case- and diacritic-insensitively", () => {
    const target = chat({
      title: "Jáchym Šolta",
      last_message_preview: "Zítra na Černém mostě",
    });
    expect(chatMatchesInboxQuery(target, "Jachym Solta")).toBe(true);
    expect(chatMatchesInboxQuery(target, "  jachym  ")).toBe(true);
    expect(chatMatchesInboxQuery(target, "cernem moste")).toBe(true);
    expect(chatMatchesInboxQuery(target, "zzz")).toBe(false);
    expect(chatMatchesInboxQuery(target, "   ")).toBe(true);
  });

  it("does not match account display names or source labels", () => {
    const igChat = chat({
      title: "Some Person",
      source: "instagram",
      account_id: "account-ig",
      last_message_preview: "Hello there",
    });
    expect(chatMatchesInboxQuery(igChat, "Jáchym Šolta")).toBe(false);
    expect(chatMatchesInboxQuery(igChat, "Jachym Solta")).toBe(false);
    expect(chatMatchesInboxQuery(igChat, "instagram")).toBe(false);
    expect(chatMatchesInboxQuery(igChat, "Some Person")).toBe(true);
    expect(chatMatchesInboxQuery(igChat, "hello there")).toBe(true);
  });
});
