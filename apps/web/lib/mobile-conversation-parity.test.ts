import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Chat, Message } from "@ppipac/contracts";

import { Composer } from "@/components/composer";
import { Conversation } from "@/components/conversation";
import { MessageItem } from "@/components/message-item";
import { ToastProvider } from "@/components/ui/toast";
import { FALLBACK_CAPABILITIES } from "@/lib/capabilities";
import { I18nProvider } from "@/lib/i18n/provider";

function readWeb(relativePath: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../${relativePath}`, import.meta.url)),
    "utf8",
  );
}

const css = readWeb("app/globals.css").replace(/\/\*[\s\S]*?\*\//g, "");
const conversationSource = readWeb("components/conversation.tsx");
const messageItemSource = readWeb("components/message-item.tsx");
const composerSource = readWeb("components/composer.tsx");

const mobileCss =
  css.match(/@media \(max-width: 767px\)\s*\{([\s\S]*?)\n\}/g)?.join("\n") ??
  "";
const mobileBlock = css.slice(css.lastIndexOf("@media (max-width: 767px)"));

const noop = () => undefined;

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "msg-1",
    chat_id: "group-1",
    sender_id: "u2",
    sender_name: "Alice",
    direction: "incoming",
    kind: "text",
    text: "Hello group",
    media: null,
    timestamp: "2026-12-31T12:00:00.000Z",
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
  return {
    id: "group-1",
    title: "Team",
    kind: "group",
    avatar_url: null,
    last_message_at: "2026-12-31T12:00:00.000Z",
    unread_count: 0,
    archived: false,
    muted: false,
    source: "whatsapp",
    ...overrides,
  } as unknown as Chat;
}

describe("mobile conversation, bubble, typing and composer parity CSS", () => {
  it("uses 1px message rows, 10px group starts and zero bubble block margins on mobile", () => {
    expect(mobileBlock).toMatch(/\.msg-group\.msg-group\s*\{[^}]*margin-block:\s*0/);
    expect(mobileBlock).toMatch(/\.msg-group-row\s*\{[^}]*padding-block:\s*1px/);
    expect(mobileBlock).toMatch(/\.msg-row-group\s*\{[^}]*margin-top:\s*10px/);
    expect(mobileBlock).toMatch(/\.day-separator\s*\{[^}]*padding:\s*14px 24px/);
    expect(mobileBlock).toMatch(/\.msg-system-row\s*\{[^}]*padding:\s*10px 24px/);
  });

  it("draws the compact native typing bubble without a border", () => {
    const typing = mobileBlock.match(/\.typing-bubble\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(typing).toContain("min-width: 56px");
    expect(typing).toContain("min-height: 36px");
    expect(typing).toContain("padding: 6px 9px");
    expect(typing).toContain("border: 0");
    expect(typing).toContain("background: var(--color-bubble-in)");
    expect(mobileBlock).toMatch(
      /\.typing-bubble \.typing-dot\s*\{[^}]*width:\s*4px[^}]*height:\s*4px/,
    );
  });

  it("hides the hover action pill on mobile and presents actions as a bottom sheet", () => {
    expect(mobileBlock).toMatch(/\.msg-foot\s*\{[^}]*opacity:\s*0/);
    expect(mobileBlock).toMatch(/\.msg-foot\.is-open/);
    expect(mobileBlock).toMatch(/\.msg-action-menu\s*\{[^}]*position:\s*fixed/);
    expect(mobileBlock).toMatch(/\.msg-action-menu\s*\{[^}]*bottom:\s*calc\(0\.5rem \+ var\(--safe-bottom\)\)/);
    expect(messageItemSource).not.toContain("max-md:pointer-events-auto");
    expect(messageItemSource).not.toContain("max-md:opacity-100");
  });

  it("keeps desktop bubble rules untouched outside the mobile media query", () => {
    const desktopBlock = css.slice(0, css.lastIndexOf("@media (max-width: 767px)"));
    expect(desktopBlock).toMatch(
      /html\[data-appearance\]:not\(\[data-appearance="ppipac"\]\) \.msg-group\s*\{[^}]*margin-block:\s*0\.5rem/,
    );
  });
});

describe("mobile conversation header and message rows", () => {
  it("uses a 52px safe-area header whose title/avatar opens details", () => {
    expect(conversationSource).toContain("msg-header");
    expect(conversationSource).toContain(
      "max-md:min-h-[calc(52px_+_var(--safe-top))]",
    );
    expect(conversationSource).toContain('t("chat.openDetails", { title: chat.title })');
    expect(conversationSource).toMatch(
      /onClick=\{onToggleDetails\}[\s\S]{0,400}md:hidden/,
    );
    expect(conversationSource).toMatch(
      /className="hidden min-h-11[^"]*md:inline-flex"[\s\S]{0,120}<span className="hidden sm:inline">Details<\/span>/,
    );
  });

  it("renders 28px sender avatars, sender names, day separators and compact typing", () => {
    expect(conversationSource).toContain("msg-row-group");
    expect(conversationSource).toContain("msg-avatar-gutter");
    expect(conversationSource).toMatch(/size=\{28\}/);
    expect(conversationSource).toContain("msg-sender");
    expect(conversationSource).toContain("day-separator");
    expect(conversationSource).toContain("typing-row");
    expect(conversationSource).toContain("typing-bubble");
  });

  it("supports long-press and context-menu actions while keeping the hover pill keyboard reachable", () => {
    expect(messageItemSource).toContain("onContextMenu");
    expect(messageItemSource).toContain("onPointerDown={beginLongPress}");
    expect(messageItemSource).toContain("msg-action-menu");
    expect(messageItemSource).toContain("msg-menu-item");
    expect(messageItemSource).toContain("msg-group-row");
    expect(messageItemSource).toMatch(/focus-within:opacity-100/);
  });

  it("renders the mobile header, group sender and typing bubble in markup", () => {
    const html = renderToStaticMarkup(
      createElement(ToastProvider, {
        children: createElement(I18nProvider, {
          initialLocale: "en",
          children: createElement(Conversation, {
            chat: chat(),
            chatId: "group-1",
            chatsLoading: false,
            messages: [message()],
            loading: false,
            loadingOlder: false,
            hasMore: false,
            error: null,
            typingUsers: [{ id: "u2", name: "Alice" }],
            online: true,
            source: "whatsapp",
            account: null,
            capabilities: FALLBACK_CAPABILITIES.whatsapp,
            currentUserId: "me",
            threadCounts: {},
            onBack: noop,
            onLoadOlder: async () => undefined,
            onRetry: noop,
            onSend: async () => true,
            onSaveEdit: async () => true,
            onDelete: async () => undefined,
            onReveal: async () => undefined,
            onRetryMessage: noop,
            onUpdated: noop,
            onTyping: noop,
            onToggleDetails: noop,
            detailsOpen: false,
            onOpenSources: noop,
            onReact: async () => undefined,
            onStar: async () => undefined,
            onVotePoll: async () => undefined,
            onClosePoll: async () => undefined,
            onOpenThread: noop,
            onCreatePoll: async () => undefined,
          }),
        }),
      }),
    );
    expect(html).toContain('aria-label="Team. Open conversation details"');
    expect(html).toContain("msg-avatar-gutter");
    expect(html).toContain("msg-sender");
    expect(html).toContain("Alice");
    expect(html).toContain("msg-row-group");
    expect(html).toContain("day-separator");
    expect(html).toContain("typing-bubble");
    expect(html).toContain("msg-group-row");
    expect(html).not.toContain("max-md:pointer-events-auto");
  });
});

describe("mobile composer parity", () => {
  it("uses a borderless raised pill, in-pill attach/camera and a filled accent mic slot", () => {
    expect(composerSource).toMatch(
      /rounded-\[var\(--radius-composer\)\] bg-paper-raised transition-colors md:border/,
    );
    expect(composerSource).toContain('capture="environment"');
    expect(composerSource).toContain("cameraInputRef");
    expect(composerSource).toContain("max-md:order-2");
    expect(composerSource).toContain("max-md:order-3");
    expect(composerSource).toContain("max-md:hidden");
    expect(composerSource).toMatch(
      /rounded-full border-0 bg-signal text-accent-ink transition-colors hover:bg-accent-hover[\s\S]{0,500}md:border md:border-rule md:bg-paper-raised md:text-moss/,
    );
    expect(composerSource).toContain("max-md:pt-1.5");
  });

  it("renders attach, camera, schedule and idle accent mic controls with existing labels", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialLocale: "en",
        children: createElement(Composer, {
          locked: false,
          chatTitle: "Alice",
          capabilities: FALLBACK_CAPABILITIES.whatsapp,
          source: "whatsapp",
          replyTo: null,
          editing: null,
          onCancelReply: noop,
          onCancelEdit: noop,
          onSend: async () => true,
          onSchedule: async () => true,
          onSaveEdit: async () => true,
          onTyping: noop,
        }),
      }),
    );
    expect(html).toContain('aria-label="Attach"');
    expect(html).toContain('aria-label="Camera"');
    expect(html).toContain('aria-label="Photo and video"');
    expect(html).toContain('capture="environment"');
    expect(html).toContain('aria-label="Record a voice note"');
    expect(html).toContain('aria-label="Send later"');
    expect(html).toContain("max-md:hidden");
    expect(html).toContain("max-md:order-3");
  });

  it("keeps the message action pill off mobile in rendered message markup", () => {
    const html = renderToStaticMarkup(
      createElement(ToastProvider, {
        children: createElement(I18nProvider, {
          initialLocale: "en",
          children: createElement(MessageItem, {
            message: message(),
            chatTitle: "Team",
            senderLabel: "Alice",
            replyMessage: null,
            showDelivery: false,
            capabilities: FALLBACK_CAPABILITIES.whatsapp,
            source: "whatsapp",
            currentUserId: "me",
            chatId: "group-1",
            chatKind: "group",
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
    expect(html).toContain("msg-foot");
    expect(html).toContain('aria-label="Message actions"');
    expect(html).not.toContain("max-md:opacity-100");
    expect(html).not.toContain("max-md:pointer-events-auto");
  });
});
