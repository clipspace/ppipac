import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Message } from "@ppipac/contracts";

import { PollCard } from "@/components/poll-card";
import { LOCAL_CAPABILITIES } from "@/lib/capabilities";
import type { Poll } from "@/lib/beta";
import { I18nProvider } from "@/lib/i18n/provider";

const NOW = new Date("2026-06-01T12:00:00Z");

function poll(): Poll {
  return {
    id: "poll-1",
    question: "Where?",
    options: [
      { id: "a", text: "Park" },
      { id: "b", text: "Cafe" },
    ],
    multiple: false,
    anonymous: false,
    expires_at: null,
    closed: false,
    native: false,
    votes: [],
    totals: [],
  };
}

function message(): Message {
  return {
    id: "message-1",
    chat_id: "chat-1",
    sender_id: "u1",
    direction: "incoming",
    kind: "poll",
    text: null,
    media: null,
    timestamp: NOW.toISOString(),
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
  } as Message;
}

function renderPoll(locale: "en" | "cs" = "en"): string {
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: locale,
      children: createElement(PollCard, {
        poll: poll(),
        message: message(),
        chatTitle: "Team",
        senderLabel: "Ada",
        source: "local",
        capabilities: LOCAL_CAPABILITIES,
        currentUserId: "u1",
        canClose: false,
        onVote: async () => undefined,
        onClosePoll: async () => undefined,
      }),
    }),
  );
}

describe("PollCard share action", () => {
  it("renders a localized 44px Share button with an accessible name", () => {
    const html = renderPoll("en");
    expect(html).toContain('aria-label="Share poll"');
    expect(html).toContain('title="Share poll"');
    expect(html).toContain(">Share<");
    expect(html).toContain("min-h-11");
  });

  it("uses the Czech Share label on the Czech locale", () => {
    const html = renderPoll("cs");
    expect(html).toContain('aria-label="Sdílet anketu"');
    expect(html).toContain("Sdílet");
  });
});
