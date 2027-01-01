import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readWeb(path: string): string {
  return readFileSync(resolve(root, path), "utf8");
}

describe("native-mobile shell parity V1", () => {
  it("drops the duplicate MobileBar chrome from the shell", () => {
    const control = readWeb("components/control-room.tsx");
    expect(control).not.toMatch(/MobileBar/);
    expect(control).not.toMatch(/<StatusSheet/);

    const spine = readWeb("components/status-spine.tsx");
    expect(spine).not.toMatch(/export function MobileBar/);
    expect(spine).toMatch(/title\?: string/);
  });

  it("mobile inbox is search pill plus native five filter tabs", () => {
    const list = readWeb("components/chat-list.tsx");
    expect(list).toMatch(
      /MOBILE_FILTERS\s*=\s*\[\s*"all",\s*"unread",\s*"archived",\s*"starred",\s*"snoozed",?\s*\]/,
    );
    expect(list).toMatch(/chat\.filterStarred/);
    expect(list).toMatch(
      /className="hidden min-h-10 items-center gap-1 pr-2 pl-4 md:flex"/,
    );
    expect(list).toMatch(/role="tablist"/);
    expect(list).toMatch(/role="tab"/);
    expect(list).toMatch(/hidden md:block/);
    expect(list).toMatch(
      /absolute top-1\/2 right-1 z-10 hidden -translate-y-1\/2 md:block/,
    );
    expect(list).toMatch(/md:pr-12/);
    expect(list).toMatch(/chatFlags\(chat\)/);
    expect(list).toMatch(/StarIcon/);
    expect(list).toMatch(/onPointerDown=\{\(event\) => startLongPress/);
    expect(list).toMatch(/<MobileFabMenu/);
    expect(list).toMatch(/<MobileChatActions/);
    expect(list).toMatch(/<ConfirmDialog/);
    expect(list).toMatch(/chat\.nothingStarred/);
  });

  it("dock is the native four-destination floating capsule", () => {
    const dock = readWeb("components/shell-dock.tsx");
    expect(dock).toMatch(/h-14/);
    expect(dock).toMatch(/rounded-\[28px\]/);
    expect(dock).toMatch(/px-3/);
    expect(dock).toMatch(/pb-\[max\(0\.5rem,env\(safe-area-inset-bottom\)\)\]/);
    expect(dock).toMatch(/bg-transparent/);
    expect(dock).toMatch(/md:hidden/);
    expect(dock).toMatch(/accent-tint-15/);
    expect(dock).toMatch(/text-\[13px\]/);
    expect(dock).toMatch(/id: "messages"/);
    expect(dock).toMatch(/id: "clipPal"/);
    expect(dock).toMatch(/id: "settings"/);
    expect(dock).toMatch(/id: "account"/);
    expect(dock).not.toMatch(/id: "saved"/);
    expect(dock).not.toMatch(/id: "rules"/);
    expect(dock).toMatch(/openAssistantChat/);
    expect(dock).toMatch(/<StatusSheet/);
    expect(dock).toMatch(/aria-current=/);
    expect(dock).toMatch(/motion-reduce:transition-none/);
  });

  it("account sheet keeps status, saved and rules one tap away", () => {
    const spine = readWeb("components/status-spine.tsx");
    expect(spine).toMatch(/href="\/app\/sources"/);
    expect(spine).toMatch(/href="\/app\/saved"/);
    expect(spine).toMatch(/href="\/app\/rules"/);
    expect(spine).toMatch(/nav\.lockNow/);
    expect(spine).toMatch(/status\.manageAccounts/);
  });

  it("fab and long-press sheet follow native geometry and motion", () => {
    const fab = readWeb("components/mobile-fab-menu.tsx");
    expect(fab).toMatch(/h-\[60px\] w-\[60px\]/);
    expect(fab).toMatch(/min-h-12 min-w-12/);
    expect(fab).toMatch(/rounded-full/);
    expect(fab).toMatch(/motion-reduce:transition-none/);
    expect(fab).toMatch(/md:hidden/);
    expect(fab).toMatch(/compose\.open/);
    expect(fab).toMatch(/compose\.close/);

    const sheet = readWeb("components/mobile-chat-actions.tsx");
    expect(sheet).toMatch(/NotificationLevelPicker/);
    expect(sheet).toMatch(/details\.star/);
    expect(sheet).toMatch(/chat\.pinToTop/);
    expect(sheet).toMatch(/chat\.openConversation/);
  });

  it("mobile shell files avoid raw colours", () => {
    for (const path of [
      "components/chat-list.tsx",
      "components/shell-dock.tsx",
      "components/status-spine.tsx",
      "components/control-room.tsx",
      "components/mobile-fab-menu.tsx",
      "components/mobile-chat-actions.tsx",
    ]) {
      const source = readWeb(path);
      expect(source, `${path} raw hex colour`).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(source, `${path} hsl colour`).not.toMatch(/\bhsla?\(/i);
      expect(source, `${path} rgb colour`).not.toMatch(
        /\brgba?\((?!\s*0\s*,\s*0\s*,\s*0\s*,)/i,
      );
    }
  });
});
