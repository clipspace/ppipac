import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Message } from "@ppipac/contracts";

import { MessageItem } from "@/components/message-item";
import { ToastProvider } from "@/components/ui/toast";
import { FALLBACK_CAPABILITIES } from "@/lib/capabilities";
import type { Locale } from "@/lib/i18n";
import { I18nProvider } from "@/lib/i18n/provider";

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    chat_id: "10000000-0000-4000-8000-000000000001",
    sender_id: "20000000-0000-4000-8000-000000000001",
    sender_name: "Alice",
    direction: "incoming",
    kind: "system",
    text: "Chat updated.",
    media: null,
    timestamp: "2026-12-02T12:00:00.000Z",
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

const noop = () => undefined;

function render(row: Message, locale: Locale = "en"): string {
  return renderToStaticMarkup(
    createElement(ToastProvider, {
      children: createElement(I18nProvider, {
        initialLocale: locale,
        children: createElement(MessageItem, {
          message: row,
          chatTitle: "Alice",
          senderLabel: "Alice",
          replyMessage: null,
          showDelivery: false,
          capabilities: FALLBACK_CAPABILITIES.instagram,
          source: "instagram",
          currentUserId: "me",
          onReply: noop,
          onEdit: noop,
          onDelete: async () => undefined,
          onReveal: async () => undefined,
          onRetry: noop,
          onUpdated: noop,
        }),
      }),
    }),
  );
}

describe("MessageItem system dividers", () => {
  it("renders nothing for legacy generic Chat updated placeholders", () => {
    for (const text of [
      "Chat updated.",
      "Chat updated",
      "  CHAT UPDATED!!! ",
      "Thread updated.",
      "[xma_clip message]",
      "   ",
      null,
    ]) {
      const html = render(message({ text }));
      expect(html, String(text)).not.toContain("data-message-id");
      expect(html, String(text)).not.toContain('role="status"');
      expect(html, String(text)).not.toContain("Chat updated");
      expect(html, String(text)).not.toContain("Thread updated");
    }
  });

  it("renders a meaningful structured activity as a subtle centered divider", () => {
    const html = render(
      message({
        text: "Chat updated.",
        raw_metadata: { activity_type: "member_joined", actor_name: "Alice" },
      }),
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="System notice: Alice joined the group"');
    expect(html).toContain("Alice joined the group");
    expect(html).toContain('dir="auto"');
    expect(html).toContain("max-w-[48ch]");
    expect(html).toContain("text-moss");
    expect(html).toContain("<svg");
    expect(html).not.toContain("Chat updated.");
    expect(html).not.toContain("msg-group");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Message actions");
    expect(html).not.toContain('role="menu"');
  });

  it("interpolates actor and target and uses the requested locale", () => {
    const added = render(
      message({
        raw_metadata: {
          activity_type: "member_added",
          actor_name: "Alice",
          target_name: "Bob",
        },
      }),
    );
    expect(added).toContain("Alice added Bob to the group");

    const czech = render(
      message({
        raw_metadata: { activity_type: "member_left", actor_name: "Bob" },
      }),
      "cs",
    );
    expect(czech).toContain("Bob opustil skupinu");
    expect(czech).toContain(
      'aria-label="Systémové oznámení: Bob opustil skupinu"',
    );
  });

  it("renders unknown non-generic system text sanitized and centered", () => {
    const html = render(
      message({ text: "  Alice \n\t changed   things  " }),
    );
    expect(html).toContain('role="status"');
    expect(html).toContain("Alice changed things");
    expect(html).toContain("max-w-[48ch]");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Message actions");
  });
});
