import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Message, MessageReplyPreview } from "@ppipac/contracts";

import { Composer } from "@/components/composer";
import { MessageItem } from "@/components/message-item";
import { ToastProvider } from "@/components/ui/toast";
import { FALLBACK_CAPABILITIES } from "@/lib/capabilities";
import type { Locale } from "@/lib/i18n";
import { I18nProvider } from "@/lib/i18n/provider";
import {
  privateReplyDraftFromMessage,
  privateReplyDraftFromSnapshot,
  parsePrivateReplySnapshot,
} from "@/lib/private-reply";

const noop = () => undefined;

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "dm-msg-1",
    chat_id: "dm-chat-1",
    sender_id: "me",
    sender_name: "Me",
    direction: "outgoing",
    kind: "text",
    text: null,
    media: null,
    timestamp: "2026-12-31T12:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: "group-msg-1",
    reactions: [],
    status: "sent",
    raw_metadata: null,
    ...overrides,
  };
}

function privatePreview(
  overrides: Record<string, unknown> = {},
): MessageReplyPreview {
  return {
    id: "group-msg-1",
    direction: null,
    sender_id: "u2",
    sender_name: "Alice",
    kind: "text",
    text: "Secret plan",
    media: null,
    deleted: false,
    created_at: "2026-12-31T11:00:00.000Z",
    private_reply: true,
    source_chat_id: "group-1",
    source_chat_title: "Team",
    source_sender_name: "Alice",
    source_sender_id: "u2",
    source_message_id: "group-msg-1",
    source_kind: "text",
    source_text_snapshot: "Secret plan",
    ...overrides,
  } as unknown as MessageReplyPreview;
}

function renderItem(
  row: Message,
  options: {
    locale?: Locale;
    chatTitle?: string;
    onOpenQuotedMessage?: (chatId: string | null, messageId: string | null) => void;
  } = {},
): string {
  return renderToStaticMarkup(
    createElement(ToastProvider, {
      children: createElement(I18nProvider, {
        initialLocale: options.locale ?? "en",
        children: createElement(MessageItem, {
          message: row,
          chatTitle: options.chatTitle ?? "Alice",
          senderLabel: "Me",
          replyMessage: null,
          showDelivery: false,
          capabilities: FALLBACK_CAPABILITIES.whatsapp,
          source: "whatsapp",
          currentUserId: "me",
          chatId: "dm-chat-1",
          chatKind: "direct",
          onJumpToMessage: noop,
          onOpenQuotedMessage: options.onOpenQuotedMessage ?? noop,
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

describe("MessageItem hydrated private reply quotes", () => {
  it("renders the source sender, group title and a cross-chat jump button", () => {
    const html = renderItem(
      message({ reply_to: "group-msg-1", reply: privatePreview() }),
    );
    expect(html).toContain("Alice · Team");
    expect(html).toContain("Secret plan");
    expect(html).toContain("msg-quote");
    expect(html).toContain("border-s-2");
    expect(html).toContain('aria-label="Open quoted message from Team"');
    expect(html).toContain("<button");
  });

  it("localizes media placeholders and keeps view-once details redacted", () => {
    const mediaHtml = renderItem(
      message({
        reply_to: "group-msg-1",
        reply: privatePreview({
          kind: "image",
          text: null,
          media: { kind: "image", mime_type: "image/jpeg" },
          source_kind: "image",
          source_text_snapshot: null,
          source_media_kind: "image",
        }),
      }),
      { locale: "cs" },
    );
    expect(mediaHtml).toContain("Fotka");
    expect(mediaHtml).toContain("Alice · Team");

    const onceHtml = renderItem(
      message({
        reply_to: "group-msg-1",
        reply: privatePreview({
          kind: "image",
          text: "caption secret",
          source_kind: "image",
          source_text_snapshot: "caption secret",
          source_view_once: true,
        }),
      }),
    );
    expect(onceHtml).toContain("View-once photo");
    expect(onceHtml).not.toContain("caption secret");

    const deletedHtml = renderItem(
      message({
        reply_to: "group-msg-1",
        reply: privatePreview({
          text: "secret",
          source_text_snapshot: "secret",
          deleted: true,
        }),
      }),
      { locale: "cs" },
    );
    expect(deletedHtml).toContain("Zpráva smazána");
    expect(deletedHtml).not.toContain("secret");
    expect(deletedHtml).not.toContain("Alice");
  });

  it("renders legacy > private reply prefixes as a styled blockquote", () => {
    const html = renderItem(
      message({
        reply_to: null,
        text: "> Alice: legacy quote\n> line two\n\nActual reply",
      }),
    );
    expect(html).toContain("<blockquote");
    expect(html).toContain("msg-blockquote");
    expect(html).toContain("legacy quote");
    expect(html).toContain("Actual reply");
    expect(html).not.toContain("&gt; Alice");
    expect(html).not.toContain("&gt; line two");
  });
});

function renderComposer(
  privateReplyDraft: ReturnType<typeof privateReplyDraftFromSnapshot>,
  locale: Locale = "en",
): string {
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: locale,
      children: createElement(Composer, {
        locked: false,
        chatTitle: "Alice",
        capabilities: FALLBACK_CAPABILITIES.whatsapp,
        source: "whatsapp",
        replyTo: null,
        privateReplyDraft,
        editing: null,
        onCancelReply: noop,
        onCancelPrivateReply: noop,
        onCancelEdit: noop,
        onSend: async () => true,
        onSaveEdit: async () => true,
        onTyping: noop,
      }),
    }),
  );
}

describe("Composer private reply quote card", () => {
  it("shows sender · group and the clean snippet instead of a > draft prefix", () => {
    const draft = privateReplyDraftFromMessage(
      message({
        id: "group-msg-1",
        chat_id: "group-chat-1",
        sender_id: "u2",
        sender_name: "Alice",
        direction: "incoming",
        text: "Meet at eight",
        media: null,
      }),
      "Alice",
      { id: "group-chat-1", title: "Team" },
    );
    const html = renderComposer(draft);
    expect(html).toContain('aria-label="Private reply"');
    expect(html).toContain("Alice · Team");
    expect(html).toContain("Meet at eight");
    expect(html).toContain('aria-label="Cancel reply"');
    expect(html).not.toContain("&gt; Alice");
  });

  it("shows media and view-once placeholders without leaking captions", () => {
    const mediaDraft = privateReplyDraftFromMessage(
      message({
        id: "group-msg-2",
        chat_id: "group-chat-1",
        sender_id: "u2",
        sender_name: "Alice",
        direction: "incoming",
        kind: "image",
        text: null,
        media: {
          id: "media-1",
          kind: "image",
          mime_type: "image/jpeg",
          file_name: "photo.jpg",
          size_bytes: 100,
          width: 10,
          height: 10,
          duration_ms: null,
          thumbnail_available: false,
        },
      }),
      "Alice",
      { id: "group-chat-1", title: "Team" },
    );
    const mediaHtml = renderComposer(mediaDraft, "cs");
    expect(mediaHtml).toContain("Fotka");
    expect(mediaHtml).toContain("Alice · Team");

    const snapshot = parsePrivateReplySnapshot({
      private_reply: true,
      source_chat_id: "group-chat-1",
      source_chat_title: "Team",
      source_sender_name: "Alice",
      source_message_id: "group-msg-3",
      source_kind: "image",
      source_text_snapshot: "secret caption",
      source_view_once: true,
    })!;
    const onceDraft = privateReplyDraftFromSnapshot(snapshot);
    const onceHtml = renderComposer(onceDraft);
    expect(onceHtml).toContain("View-once photo");
    expect(onceHtml).not.toContain("secret caption");
  });
});
