//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  chatPreview,
  colorForKey,
  isReactionOnlyText,
  isWhatsAppPlaceholder,
  linkify,
  mentionToken,
  messageSnippet,
} from "./format";
import type { BetaMessage } from "./types";

describe("isReactionOnlyText", () => {
  it("recognises the loose emoji rows old bridges stored", () => {
    expect(isReactionOnlyText("❤️")).toBe(true);
    expect(isReactionOnlyText(" 👍 ")).toBe(true);
    expect(isReactionOnlyText("🎉❤️")).toBe(true);
    expect(isReactionOnlyText("👨‍👩‍👧")).toBe(true);
  });

  it("keeps real system notices", () => {
    expect(isReactionOnlyText("Messages are end-to-end encrypted.")).toBe(false);
    expect(isReactionOnlyText("This message was deleted")).toBe(false);
    expect(isReactionOnlyText("You joined the group")).toBe(false);
    expect(isReactionOnlyText("")).toBe(false);
  });
});

describe("linkify", () => {
  it("separates links, mentions and the words between them", () => {
    const parts = linkify("hey @Anna see https://example.com/photo now");
    expect(parts.map((part) => part.type)).toEqual([
      "text",
      "mention",
      "text",
      "link",
      "text",
    ]);
    expect(parts[1]?.value).toBe("@Anna");
    expect(parts[3]?.href).toBe("https://example.com/photo");
  });

  it("replaces a raw JID token with the person's name", () => {
    const names = new Map([["420776123456", "Anna"]]);
    const parts = linkify("hey @420776123456 thanks", names);
    expect(parts.map((part) => part.value)).toEqual([
      "hey ",
      "@Anna",
      " thanks",
    ]);
    expect(parts[1]?.type).toBe("mention");
  });

  it("keeps a resolved mention's whole display name in one span", () => {
    // The server localizes `@125413296730353` to `@Jakub Sixta` at ingest, so
    // the text already carries a name with a space. The old `@[A-Za-z0-9_.-]+`
    // split it into `@Jakub` + ` Sixta` and only half the name got the accent.
    const names = new Map([["125413296730353", "Jakub Sixta"]]);
    expect(linkify("@Jakub Sixta ty des taky", names)).toEqual([
      { type: "mention", value: "@Jakub Sixta" },
      { type: "text", value: " ty des taky" },
    ]);
    // The raw token has to resolve to exactly the same single run.
    expect(linkify("@125413296730353 ty des taky", names)).toEqual([
      { type: "mention", value: "@Jakub Sixta" },
      { type: "text", value: " ty des taky" },
    ]);
    // Including when the mention is the whole message.
    expect(linkify("@Jakub Sixta", names)).toEqual([
      { type: "mention", value: "@Jakub Sixta" },
    ]);
  });

  it("reads the token from a JID or a lid", () => {
    expect(mentionToken("@420776123456@s.whatsapp.net")).toBe("420776123456");
    expect(mentionToken("420776123456:4@lid")).toBe("420776123456");
    expect(mentionToken("@Anna")).toBe("Anna");
  });

  it("does not turn an address or a word into a mention", () => {
    const parts = linkify("mail me@example.com or a@b");
    expect(parts.every((part) => part.type === "text")).toBe(true);
  });

  it("linkifies bare domains with an https href and keeps the display text", () => {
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
    const explicit = linkify("http://example.com/Path")[0];
    expect(explicit).toEqual({
      type: "link",
      value: "http://example.com/Path",
      href: "http://example.com/Path",
    });
  });

  it("leaves emails, localhost and filenames as plain text", () => {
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

  it("keeps every word of a plain Czech sentence in one text run", () => {
    expect(linkify("já ho znám ze školy")).toEqual([
      { type: "text", value: "já ho znám ze školy" },
    ]);
  });
});

describe("chatPreview", () => {
  it("does not surface an old reaction row as the preview", () => {
    expect(chatPreview("❤️", null)).toBe("No messages yet");
    expect(chatPreview("See you at six", null)).toBe("See you at six");
  });

  it("labels a view-once message without exposing its caption", () => {
    const viewOnce = {
      id: "v1",
      chat_id: "c1",
      sender_id: "bob",
      timestamp: "2026-12-14T14:10:00.000Z",
      direction: "incoming",
      kind: "image",
      status: "delivered",
      text: "secret caption",
      media: { kind: "image" },
      poll: null,
      reactions: [],
      view_once: true,
    } as unknown as Parameters<typeof messageSnippet>[0];
    expect(messageSnippet(viewOnce)).toBe("View-once photo");
    const video = {
      ...viewOnce,
      kind: "video",
      media: { kind: "video" },
    } as unknown as Parameters<typeof messageSnippet>[0];
    expect(messageSnippet(video)).toBe("View-once video");
    expect(
      messageSnippet({ ...viewOnce, media: null, text: "still secret" } as unknown as Parameters<typeof messageSnippet>[0]),
    ).toBe("View-once media");
  });
});

describe("system notice snippets", () => {
  const system = (overrides: Partial<BetaMessage> = {}) =>
    ({
      id: "s1",
      chat_id: "c1",
      sender_id: "bob",
      timestamp: "2026-12-14T14:10:00.000Z",
      direction: "incoming",
      kind: "system",
      status: "delivered",
      text: "Chat updated.",
      media: null,
      poll: null,
      reactions: [],
      raw_metadata: null,
      ...overrides,
    }) as unknown as BetaMessage;

  it("hides the legacy generic placeholder from snippets and previews", () => {
    expect(messageSnippet(system())).toBe("");
    expect(chatPreview("Chat updated.", null)).toBe("No messages yet");
    expect(
      chatPreview("Chat updated.", system({ text: "Alice joined" })),
    ).toBe("Alice joined");
  });

  it("uses the sanitized text for meaningful system rows", () => {
    expect(
      messageSnippet(system({ text: "  Alice \n joined   again " })),
    ).toBe("Alice joined again");
  });

  it("localises structured activity rows", () => {
    const snippet = messageSnippet(
      system({
        raw_metadata: { activity_type: "member_joined", actor_name: "Alice" },
      }),
    );
    expect(snippet).toContain("Alice");
    expect(snippet).not.toBe("Chat updated.");
  });
});

describe("WhatsApp placeholders", () => {
  it("recognises the wait-for-a-message stand-in", () => {
    expect(
      isWhatsAppPlaceholder(
        "Waiting for this message. This may take a while. Learn more.",
      ),
    ).toBe(true);
    expect(
      isWhatsAppPlaceholder("  waiting for this message.  THIS may take a while.\n"),
    ).toBe(true);
    expect(isWhatsAppPlaceholder("Waiting for the bus")).toBe(false);
    expect(isWhatsAppPlaceholder("")).toBe(false);
  });

  it("never quotes the placeholder as if it were content", () => {
    const placeholder = {
      id: "p1",
      chat_id: "c1",
      sender_id: "120363041208266147@g.us",
      timestamp: "2026-12-14T14:10:00.000Z",
      direction: "incoming",
      kind: "text",
      status: "delivered",
      text: "Waiting for this message. This may take a while. Learn more.",
      media: null,
      poll: null,
      reactions: [],
    } as unknown as Parameters<typeof messageSnippet>[0];
    expect(messageSnippet(placeholder)).toBe("Message hasn't arrived");
  });
});

describe("call snippets", () => {
  const base = {
    id: "c1",
    chat_id: "chat-1",
    sender_id: "bob",
    timestamp: "2026-12-14T14:10:00.000Z",
    direction: "incoming",
    kind: "call" as const,
    text: null,
    media: null,
    poll: null,
    status: "delivered",
    raw_metadata: null,
  };

  it("reports a missed call", () => {
    expect(
      messageSnippet({ ...base, raw_metadata: { status: "missed" } } as unknown as BetaMessage),
    ).toBe("Missed call");
  });

  it("reports a declined call", () => {
    expect(
      messageSnippet({ ...base, raw_metadata: { status: "declined" } } as unknown as BetaMessage),
    ).toBe("Declined call");
  });

  it("reports an answered call", () => {
    expect(
      messageSnippet({ ...base, raw_metadata: { status: "answered" } } as unknown as BetaMessage),
    ).toBe("Call");
  });

  it("uses video variants when is_video is set", () => {
    expect(
      messageSnippet({
        ...base,
        raw_metadata: { status: "missed", is_video: true },
      } as unknown as BetaMessage),
    ).toBe("Missed video call");
    expect(
      messageSnippet({
        ...base,
        raw_metadata: { status: "answered", is_video: true },
      } as unknown as BetaMessage),
    ).toBe("Video call");
  });

  it("reports Instagram started and ended call events", () => {
    expect(
      messageSnippet({
        ...base,
        raw_metadata: { status: "started", is_video: true },
      } as unknown as BetaMessage),
    ).toBe("Video call started");
    expect(
      messageSnippet({
        ...base,
        raw_metadata: { status: "started", is_video: false },
      } as unknown as BetaMessage),
    ).toBe("Call started");
    expect(
      messageSnippet({
        ...base,
        raw_metadata: { status: "ended", is_video: true },
      } as unknown as BetaMessage),
    ).toBe("Video call ended");
    expect(
      messageSnippet({
        ...base,
        raw_metadata: { status: "ended", is_video: false },
      } as unknown as BetaMessage),
    ).toBe("Call ended");
  });

  it("computes the inbox preview from call metadata instead of a generic attachment line", () => {
    const call = {
      ...base,
      raw_metadata: { status: "started", is_video: true },
    } as unknown as BetaMessage;
    expect(chatPreview("Sent an attachment", call)).toBe(
      "Video call started",
    );
  });
});

describe("colorForKey", () => {
  it("is stable for the same id and spreads different ids", () => {
    expect(colorForKey("26607423103154@lid")).toBe(
      colorForKey("26607423103154@lid"),
    );
    const colors = new Set(
      Array.from({ length: 20 }, (_, index) => colorForKey(`sender-${index}`)),
    );
    expect(colors.size).toBeGreaterThan(3);
  });

  it("falls back to something rather than undefined", () => {
    expect(colorForKey("")).toMatch(/^#[0-9A-F]{6}$/i);
  });
});
