import { describe, expect, it } from "vitest";

import type { BetaMessage, ChatRow } from "./types";
import {
  noticeAccessibilityLabel,
  noticeChatTitle,
  noticeMessageLine,
  type NoticeLike,
} from "./notice-copy";

function message(overrides: Partial<BetaMessage> = {}): BetaMessage {
  return {
    id: "m1",
    chat_id: "c1",
    sender_id: "111@s.whatsapp.net",
    sender_name: "Bachy",
    timestamp: "2026-12-16T10:00:00.000Z",
    direction: "incoming",
    kind: "text",
    status: "delivered",
    text: "ahoj",
    media: null,
    poll: null,
    reactions: [],
    deleted: false,
    ...overrides,
  } as BetaMessage;
}

function notice(overrides: Partial<NoticeLike> = {}): NoticeLike {
  return {
    chatId: "c1",
    title: "Rodina",
    body: "ahoj",
    at: 1_766_000_000_000,
    ...overrides,
  };
}

function row(
  kind: ChatRow["chat"]["kind"],
  last: BetaMessage | null,
  title = "Rodina",
): {
  chat: Pick<ChatRow["chat"], "kind" | "title">;
  last_message: BetaMessage | null;
} {
  return { chat: { kind, title }, last_message: last };
}

describe("noticeMessageLine", () => {
  it("keeps the plain body in a direct chat", () => {
    expect(noticeMessageLine(notice(), row("direct", message()))).toBe("ahoj");
  });

  it("prefixes the sender in a group", () => {
    expect(noticeMessageLine(notice(), row("group", message()))).toBe(
      "Bachy: ahoj",
    );
  });

  it("drops an unknown group sender instead of naming them", () => {
    const anonymous = message({ sender_name: null, sender_id: "999@lid" });
    expect(noticeMessageLine(notice(), row("group", anonymous))).toBe("ahoj");
  });

  it("never prefixes an outgoing message", () => {
    expect(
      noticeMessageLine(notice(), row("group", message({ direction: "outgoing" }))),
    ).toBe("ahoj");
  });

  it("does not attribute a reminder to the last writer", () => {
    const reminder = notice({ body: "A reminder is due. Nothing was sent." });
    expect(noticeMessageLine(reminder, row("group", message()))).toBe(
      "A reminder is due. Nothing was sent.",
    );
  });

  it("keeps the body when the chat is not cached yet", () => {
    expect(noticeMessageLine(notice(), undefined)).toBe("ahoj");
  });

  it("resolves the sender through the merged contact map and rejects placeholders", () => {
    const lid = "247570538430587@lid";
    const contacts = [
      {
        id: lid,
        name: "Jana Maršálová",
        phone_number: "+420 602 051 566",
      },
      {
        id: "126361246217616@lid",
        name: "+420∙∙∙∙∙∙∙66",
        phone_number: null,
      },
    ];
    expect(
      noticeMessageLine(
        notice(),
        row("group", message({ sender_id: lid, sender_name: "Blbýsek 💀" })),
        { contacts },
      ),
    ).toBe("Jana Maršálová: ahoj");
    expect(
      noticeMessageLine(
        notice(),
        row(
          "group",
          message({
            sender_id: "126361246217616@lid",
            sender_name: "+420∙∙∙∙∙∙∙66",
          }),
        ),
        { contacts },
      ),
    ).toBe("ahoj");
  });

  it("resolves the heads-up title from contacts instead of a masked/raw LID title", () => {
    const lid = "247570538430587@lid";
    const contacts = [
      { id: lid, name: "Jana Maršálová", phone_number: null },
    ];
    expect(
      noticeChatTitle(
        notice({ title: "+420∙∙∙∙∙∙∙66" }),
        {
          chat: {
            kind: "direct",
            title: "+420∙∙∙∙∙∙∙66",
            remote_id: lid,
          },
          last_message: null,
        },
        { contacts },
      ),
    ).toBe("Jana Maršálová");
    expect(
      noticeChatTitle(
        notice({ title: "+420∙∙∙∙∙∙∙66" }),
        undefined,
      ),
    ).not.toContain("∙");
  });
});

describe("noticeAccessibilityLabel", () => {
  it("names the chat and the message", () => {
    expect(noticeAccessibilityLabel(notice(), "Bachy: ahoj")).toBe(
      "Rodina. Bachy: ahoj",
    );
  });

  it("falls back to a generic chat name", () => {
    expect(noticeAccessibilityLabel(notice({ title: "  " }), "ahoj")).toBe(
      "New message. ahoj",
    );
  });
});
