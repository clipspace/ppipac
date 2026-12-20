import { describe, expect, it } from "vitest";

import type { ChatRow } from "./types";
import { chatMatchesQuery, filterChatRows } from "./chat-search";

function row(id: string, title: string): ChatRow {
  return {
    chat: {
      id,
      title,
      kind: "direct",
      avatar_url: null,
      last_message_at: null,
      unread_count: 0,
      archived: false,
      muted: false,
      source: "whatsapp",
      last_message_preview: null,
    },
    last_message: null,
  };
}

const rows = [
  row("1", "Taekwon Club"),
  row("2", "Mom"),
  row("3", "taekwon_master"),
  row("4", "@taekwon"),
];

describe("share screen chat search", () => {
  it("returns every chat in order for an empty or blank query", () => {
    expect(filterChatRows(rows, "")).toEqual(rows);
    expect(filterChatRows(rows, "   ")).toEqual(rows);
    expect(filterChatRows(rows, "")).not.toBe(rows);
  });

  it("matches titles case-insensitively", () => {
    expect(filterChatRows(rows, "TAEKWON").map((r) => r.chat.id)).toEqual([
      "1",
      "3",
      "4",
    ]);
    expect(filterChatRows(rows, "  mom ").map((r) => r.chat.id)).toEqual(["2"]);
  });

  it("matches usernames and handles in the title", () => {
    expect(filterChatRows(rows, "@taekwon").map((r) => r.chat.id)).toEqual(["4"]);
    expect(filterChatRows(rows, "taekwon_master").map((r) => r.chat.id)).toEqual([
      "3",
    ]);
  });

  it("returns nothing when no chat matches", () => {
    expect(filterChatRows(rows, "zzz")).toEqual([]);
    expect(filterChatRows([], "mom")).toEqual([]);
  });

  it("checks a single row with chatMatchesQuery", () => {
    expect(chatMatchesQuery(rows[0]!, "taekwon")).toBe(true);
    expect(chatMatchesQuery(rows[1]!, "taekwon")).toBe(false);
    expect(chatMatchesQuery(rows[1]!, "  ")).toBe(true);
  });

  it("passes contact, prefs and phone-search options through", () => {
    const phoneRow = {
      ...row("phone", "Project Alpha"),
      chat: {
        ...row("phone", "Project Alpha").chat,
        remote_id: "420777123456@s.whatsapp.net",
      },
    } as ChatRow;
    expect(
      filterChatRows([phoneRow], "777 123", {
        contacts: [
          {
            id: "420777123456@s.whatsapp.net",
            name: "Marie Nováková",
            nickname: "Mamka",
            phone_number: "+420 777 123 456",
          },
        ],
      }),
    ).toEqual([phoneRow]);
    expect(
      filterChatRows([phoneRow], "mamka", {
        contacts: [
          {
            id: "420777123456@s.whatsapp.net",
            nickname: "Mamka",
          },
        ],
      }),
    ).toEqual([phoneRow]);
    expect(
      filterChatRows([rows[0]!], "family", {
        prefs: { "1": { labels: ["Family"] } },
      }),
    ).toEqual([rows[0]]);
  });
});
