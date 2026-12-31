import { describe, expect, it } from "vitest";
import type { Chat, Message } from "@ppipac/contracts";

import {
  chatPreview,
  chatSource,
  formatBytes,
  formatDayLabel,
  formatDuration,
  formatFullTimestamp,
  formatRelativeTime,
  formatTime,
  groupMessages,
  initials,
  linkify,
  messageSnippet,
} from "@/lib/format";

function at(day: number, hour: number, minute: number): string {
  return new Date(2026, 11, day, hour, minute).toISOString();
}

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    chat_id: "10000000-0000-4000-8000-000000000001",
    sender_id: "20000000-0000-4000-8000-000000000001",
    direction: "incoming",
    kind: "text",
    text: "Hello",
    media: null,
    timestamp: at(2, 12, 0),
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "sent",
    raw_metadata: null,
    ...overrides,
  };
}

function chat(overrides: Partial<Chat> = {}): Chat {
  // Older servers omit these; the helper keeps them out so the defensive
  // fallbacks in chatSource/chatPreview are what the tests exercise.
  return {
    id: "10000000-0000-4000-8000-000000000001",
    title: "Alice",
    kind: "direct",
    avatar_url: null,
    last_message_at: at(2, 12, 0),
    unread_count: 0,
    archived: false,
    muted: false,
    ...overrides,
  } as unknown as Chat;
}

describe("conversation grouping", () => {
  it("groups consecutive messages from one sender inside five minutes", () => {
    const messages = [
      message({ id: "1", timestamp: at(2, 12, 0) }),
      message({ id: "2", timestamp: at(2, 12, 2) }),
      message({
        id: "3",
        timestamp: at(2, 12, 10),
        direction: "outgoing",
        sender_id: "me",
      }),
      message({
        id: "4",
        timestamp: at(3, 9, 0),
        text: "Next day",
      }),
    ];

    const days = groupMessages(messages, new Date(2026, 11, 3, 12, 0));
    expect(days).toHaveLength(2);
    expect(days[0]?.groups).toHaveLength(2);
    expect(days[0]?.groups[0]?.messages.map((item) => item.id)).toEqual(["1", "2"]);
    expect(days[0]?.groups[1]?.messages.map((item) => item.id)).toEqual(["3"]);
    expect(days[1]?.groups).toHaveLength(1);
  });

  it("never groups system notices", () => {
    const messages = [
      message({ id: "1", timestamp: at(2, 12, 0) }),
      message({ id: "2", kind: "system", timestamp: at(2, 12, 1), text: "Alice joined" }),
      message({ id: "3", timestamp: at(2, 12, 2) }),
    ];
    const days = groupMessages(messages, new Date(2026, 11, 2, 13, 0));
    expect(days[0]?.groups.map((group) => group.messages.length)).toEqual([1, 1, 1]);
  });

  it("drops generic Chat updated rows and their orphan day separator", () => {
    const messages = [
      message({
        id: "updated",
        kind: "system",
        timestamp: at(3, 9, 0),
        text: "Chat updated.",
      }),
      message({ id: "visible", timestamp: at(2, 12, 0) }),
    ];
    const days = groupMessages(messages, new Date(2026, 11, 3, 12, 0));
    expect(days).toHaveLength(1);
    expect(days[0]?.key).toBe("2026-12-02");
    expect(days[0]?.groups.flatMap((group) => group.messages).map((m) => m.id)).toEqual([
      "visible",
    ]);
  });

  it("hides generic system snippets and stale previews", () => {
    for (const text of ["Chat updated.", "Thread updated.", "[xma_clip message]"]) {
      expect(
        messageSnippet(message({ id: "s", kind: "system", text })),
        text,
      ).toBe("");
    }
    const stale = {
      ...chat(),
      last_message_preview: "Chat updated.",
    } as unknown as Chat;
    expect(chatPreview(stale)).not.toContain("Chat updated.");
    expect(
      chatPreview({ ...stale, last_message_preview: "Thread updated." }),
    ).not.toContain("Thread updated.");
  });

  it("renders structured system snippets with the resolver copy", () => {
    expect(
      messageSnippet(
        message({
          id: "joined",
          kind: "system",
          text: "Chat updated.",
          raw_metadata: { activity_type: "member_joined", actor_name: "Alice" },
        }),
      ),
    ).toBe("Alice joined the group");
    expect(
      messageSnippet(
        message({
          id: "unknown",
          kind: "system",
          text: "  Alice \n changed   things ",
        }),
      ),
    ).toBe("Alice changed things");
  });
});

describe("chat helpers", () => {
  it("uses the optional source and preview fields when present", () => {
    const extended = {
      ...chat(),
      source: "WhatsApp",
      last_message_preview: "The photos are in the shared folder.",
    } as unknown as Chat;
    expect(chatSource(extended)).toBe("WhatsApp");
    expect(chatPreview(extended)).toBe("The photos are in the shared folder.");
  });

  it("falls back honestly when the server does not send a preview", () => {
    expect(chatSource(chat())).toBe("WhatsApp");
    expect(chatPreview(chat(), "A cached line")).toBe("A cached line");
    expect(chatPreview(chat({ unread_count: 2 }))).toBe("2 unread messages");
    expect(chatPreview(chat({ last_message_at: null }))).toBe("No messages yet");
  });

  it("describes deleted and media messages without leaking content", () => {
    expect(messageSnippet(message({ deleted: true, text: null }))).toBe(
      "Message deleted",
    );
    expect(
      messageSnippet(
        message({
          text: null,
          kind: "image",
          media: {
            id: "media",
            kind: "image",
            mime_type: "image/jpeg",
            file_name: "photo.jpg",
            size_bytes: 2048,
            width: 800,
            height: 600,
            duration_ms: null,
            thumbnail_available: true,
          },
        }),
      ),
    ).toBe("Photo: photo.jpg");
  });
});

describe("format helpers", () => {
  it("links http(s) urls and keeps trailing punctuation outside", () => {
    const parts = linkify("See https://example.com/a?b=1, then reply.");
    expect(parts.filter((part) => part.type === "link")).toEqual([
      { type: "link", value: "https://example.com/a?b=1", href: "https://example.com/a?b=1" },
    ]);
  });

  it("links bare domains with https hrefs and keeps explicit http intact", () => {
    expect(linkify("kdyžtak clipspace.djt-group.com")).toEqual([
      { type: "text", value: "kdyžtak " },
      {
        type: "link",
        value: "clipspace.djt-group.com",
        href: "https://clipspace.djt-group.com/",
      },
    ]);
    expect(linkify("www.example.com/a, dík")).toEqual([
      {
        type: "link",
        value: "www.example.com/a",
        href: "https://www.example.com/a",
      },
      { type: "text", value: ", dík" },
    ]);
    expect(linkify("http://example.com/Path")[0]).toEqual({
      type: "link",
      value: "http://example.com/Path",
      href: "http://example.com/Path",
    });
  });

  it("does not link emails, localhost, IPs or filenames", () => {
    for (const text of [
      "mail jakub@example.com",
      "foo.bar@example.com",
      "foo@gmail.com",
      "localhost:3000",
      "127.0.0.1",
      "report.pdf",
      "file:///etc/passwd",
    ]) {
      expect(linkify(text).every((part) => part.type === "text"), text).toBe(
        true,
      );
    }
  });

  it("rejects credentialed, private-host and backslash explicit links", () => {
    for (const text of [
      "https://paypal.com@evil.com/login",
      "https://user:pass@example.com/",
      "http://127.0.0.1:8080/",
      "http://localhost:3000/a",
      "https://example.com/a\\evil",
    ]) {
      expect(linkify(text).every((part) => part.type === "text"), text).toBe(
        true,
      );
    }
  });

  it("links full Unicode domains without partial suffixes", () => {
    for (const domain of ["münich.com", "české.cz", "žluťoučký.cz"]) {
      const links = linkify(`mrkni ${domain} dík`).filter(
        (part) => part.type === "link",
      );
      expect(links, domain).toHaveLength(1);
      expect(links[0]?.value, domain).toBe(domain);
      expect(links[0]?.href, domain).toMatch(/^https:\/\//);
      expect(
        linkify(`mrkni ${domain} dík`).some(
          (part) =>
            part.type === "link" &&
            (part.value.endsWith(".com") || part.value.endsWith(".cz")) &&
            part.value !== domain,
        ),
        domain,
      ).toBe(false);
    }
    expect(linkify("foo@gmail.com").every((part) => part.type === "text")).toBe(
      true,
    );
  });

  it("formats sizes, durations, and initials", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatDuration(65_000)).toBe("1:05");
    expect(formatDuration(3_665_000)).toBe("1:01:05");
    expect(initials("Alice Example")).toBe("AE");
    expect(initials("+44 7700 900123")).toBe("23");
  });
});

describe("compact timestamps", () => {
  const now = new Date(2026, 11, 5, 12, 0);

  it("formats today as HH:mm like mobile chat bubbles", () => {
    const today = new Date(2026, 11, 5, 8, 7);
    expect(formatTime(today)).toMatch(/^08:07$/);
    expect(formatRelativeTime(today, now)).toBe(formatTime(today, "en-GB"));
  });

  it("labels yesterday, the last week and older dates", () => {
    expect(formatRelativeTime(new Date(2026, 11, 4, 23, 0), now)).toBe(
      "Yesterday",
    );
    const threeDays = new Date(2026, 11, 2, 9, 0);
    expect(formatRelativeTime(threeDays, now)).toBe(
      new Intl.DateTimeFormat("en-GB", { weekday: "short" }).format(threeDays),
    );
    const older = new Date(2026, 10, 20, 9, 0);
    expect(formatRelativeTime(older, now)).toBe(
      new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
      }).format(older),
    );
    const lastYear = new Date(2025, 11, 5, 9, 0);
    expect(formatRelativeTime(lastYear, now)).toContain("2025");
    expect(formatRelativeTime("not a date", now)).toBe("");
  });

  it("uses calendar days, not 24-hour buckets, for the weekday window", () => {
    // 28 Nov 23:00 to 5 Dec 12:00 is under 7*24 h but 7 calendar days apart.
    const sevenDays = new Date(2026, 10, 28, 23, 0);
    expect(formatRelativeTime(sevenDays, now)).toBe(
      new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
      }).format(sevenDays),
    );
  });

  it("labels day separators and full timestamps", () => {
    expect(formatDayLabel(new Date(2026, 11, 5, 8, 0), now)).toBe("Today");
    expect(formatDayLabel(new Date(2026, 11, 4, 8, 0), now)).toBe("Yesterday");
    expect(formatDayLabel(new Date(2026, 11, 2, 8, 0), now)).toMatch(
      /^Wednesday,? 2 December$/,
    );
    expect(formatDayLabel(new Date(2025, 11, 2, 8, 0), now)).toContain("2025");
    expect(formatFullTimestamp(new Date(2026, 11, 5, 14, 30))).toMatch(
      /5 December 2026/,
    );
  });
});
