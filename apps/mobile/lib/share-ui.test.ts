import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const root = decodeURIComponent(new URL("../", import.meta.url).pathname);
const read = (path: string) => readFileSync(`${root}${path}`, "utf8");

describe("share UI wiring", () => {
  it("renders the Share action row in the message actions sheet and chat wiring", () => {
    const sheet = read("components/message-actions-sheet.tsx");
    expect(sheet).toContain("canShareMessage");
    expect(sheet).toContain("onShare?: (message: BetaMessage)");
    expect(sheet).toContain('case "share":');
    expect(sheet).toContain('icon="share"');
    expect(sheet).toContain('t("chat.action.share")');
    expect(sheet).toContain('t("share.preparing")');
    expect(sheet).toContain('t("chat.shareMessageFailed")');
    expect(sheet).toContain("await onShare(active)");

    const chat = read("app/(app)/chat/[id].tsx");
    expect(chat).toContain("onShare={shareMessageFor}");
    expect(chat).toContain("shareMediaWithFallback");
    expect(chat).toContain("buildChatDeepLink(chatId, message.id)");
  });

  it("keeps media viewer, voice, feed, poll, contact and link share surfaces", () => {
    const media = read("components/media-view.tsx");
    expect(media).toContain('icon="share"');
    expect(media).toContain('t("media.shareKind"');

    const voice = read("components/voice-note.tsx");
    expect(voice).toContain('t("voice.shareAudio")');
    expect(voice).toContain('t("voice.transcriptShareHeader")');
    expect(voice).toContain("buildTranscriptSharePayload");

    const feed = read("components/experimental/experimental-feed.tsx");
    expect(feed).toContain("buildFeedSharePayload");
    expect(feed).toContain('t("experimental.actions.share")');
    expect(feed).toContain('onShare={handleSharePost}');

    const reels = read("components/experimental/experimental-reels.tsx");
    expect(reels).toContain("onShare");
    expect(reels).toContain('name="share"');

    for (const path of [
      "components/poll-card.tsx",
      "components/contact-profile-sheet.tsx",
      "components/member-sheet.tsx",
      "components/details-sheet.tsx",
      "components/link-preview-card.tsx",
      "components/instagram-reel-card.tsx",
      "components/instagram-post-viewer.tsx",
    ]) {
      const source = read(path);
      expect(source, path).toContain('"share"');
    }
  });
});
