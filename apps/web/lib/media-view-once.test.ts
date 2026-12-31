import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Message } from "@ppipac/contracts";

import { MediaView } from "@/components/media-view";
import { I18nProvider } from "@/lib/i18n/provider";

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    chat_id: "10000000-0000-4000-8000-000000000001",
    sender_id: "20000000-0000-4000-8000-000000000001",
    direction: "incoming",
    kind: "image",
    text: null,
    media: {
      id: "media-1",
      kind: "image",
      mime_type: "image/jpeg",
      file_name: "photo.jpg",
      size_bytes: 1234,
      width: 800,
      height: 600,
      duration_ms: null,
      thumbnail_available: true,
    },
    timestamp: "2026-12-02T12:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: true,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "sent",
    raw_metadata: null,
    ...overrides,
  };
}

function render(overrides: Partial<Message>): string {
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: "en",
      children: createElement(MediaView, {
        message: message(overrides),
        senderLabel: "Alice",
        onUpdated: () => undefined,
      }),
    }),
  );
}

describe("MediaView view-once privacy states", () => {
  it("shows no bytes, preview or reveal before the deliberate open", () => {
    const html = render({});
    expect(html).toContain("Open once");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<video");
    expect(html).not.toContain("Reveal archived");
  });

  it("does not show the stale opened-once/reveal card for kept view-once", () => {
    const html = render({
      viewed_at: "2026-12-02T12:01:00.000Z",
    });
    expect(html).not.toContain("Opened once");
    expect(html).not.toContain("Reveal archived");
    expect(html).not.toContain("View once");
  });

  it("keeps the view-once gate in tiles too", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialLocale: "en",
        children: createElement(MediaView, {
          message: message({}),
          senderLabel: "Alice",
          onUpdated: () => undefined,
          presentation: "tile",
        }),
      }),
    );
    expect(html).toContain("View once");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("Open photo");
  });
});
