import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/**
 * The native Android alert window is not allowed in these screens any more;
 * they use `useDialog()` from `components/ui/dialog.tsx`.
 *
 * `chat/[id].tsx` is converted by a follow-up, so it is deliberately not
 * listed here yet.
 */
const converted = [
  "app/(auth)/unlock.tsx",
  "app/(app)/accounts.tsx",
  "app/(app)/reminders.tsx",
  "app/(app)/scheduled.tsx",
  "app/(app)/connect.tsx",
  "app/(app)/rules.tsx",
  "components/message-actions-sheet.tsx",
  "components/media-view.tsx",
  "components/settings/device-section.tsx",
  "components/settings/backup-section.tsx",
  "components/settings/danger-section.tsx",
];

const mobileRoot = decodeURIComponent(
  new URL("../", import.meta.url).pathname,
);

describe("no native Alert.alert", () => {
  for (const file of converted) {
    it(file, () => {
      const source = readFileSync(`${mobileRoot}${file}`, "utf8");
      expect(source).not.toMatch(/\bAlert\.alert\s*\(/);
      expect(source).not.toMatch(
        /import\s*\{[^}]*\bAlert\b[^}]*\}\s*from\s*["']react-native["']/,
      );
    });
  }
});
