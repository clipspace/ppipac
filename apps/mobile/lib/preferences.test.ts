//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  PREFERENCE_DEFAULTS,
  PREFERENCE_KEYS,
  type UserPreferences,
} from "@ppipac/contracts";

import {
  clampAutoLockMinutes,
  hasPreferenceHint,
  mergePreferences,
  PREFERENCE_GROUPS,
  PREFERENCE_OPTIONS,
  preferenceControl,
  preferenceDisabledByIncognito,
  preferencePatch,
  preferencePending,
} from "./preferences";

describe("mergePreferences", () => {
  it("returns the defaults for a missing or unusable payload", () => {
    expect(mergePreferences(null)).toEqual(PREFERENCE_DEFAULTS);
    expect(mergePreferences(undefined)).toEqual(PREFERENCE_DEFAULTS);
    expect(mergePreferences("nope")).toEqual(PREFERENCE_DEFAULTS);
    expect(mergePreferences([["privacy.incognito", true]])).toEqual(
      PREFERENCE_DEFAULTS,
    );
  });

  it("fills missing keys with defaults instead of leaving holes", () => {
    const merged = mergePreferences({ "privacy.incognito": true });
    expect(merged["privacy.incognito"]).toBe(true);
    expect(merged["privacy.read_receipts"]).toBe(
      PREFERENCE_DEFAULTS["privacy.read_receipts"],
    );
    expect(Object.keys(merged).sort()).toEqual([...PREFERENCE_KEYS].sort());
  });

  it("keeps known keys that have the right runtime type", () => {
    const merged = mergePreferences({
      "privacy.incognito": true,
      "notifications.mode": "mentions",
      "system.auto_lock_minutes": 60,
    });
    expect(merged["privacy.incognito"]).toBe(true);
    expect(merged["notifications.mode"]).toBe("mentions");
    expect(merged["system.auto_lock_minutes"]).toBe(60);
  });

  it("drops unknown keys so a newer server cannot inject state", () => {
    const merged = mergePreferences({
      "future.something": "yes",
      "privacy.incognito": true,
    }) as UserPreferences & { "future.something"?: string };
    expect(merged["future.something"]).toBeUndefined();
    expect(merged["privacy.incognito"]).toBe(true);
    expect(Object.keys(merged).sort()).toEqual([...PREFERENCE_KEYS].sort());
  });

  it("ignores values whose type does not match the default", () => {
    const merged = mergePreferences({
      "privacy.incognito": "true",
      "privacy.read_receipts": 0,
      "notifications.mode": true,
      "system.auto_lock_minutes": "15",
      "media.save_to_device": {},
      "notifications.sound": null,
    });
    for (const key of [
      "privacy.incognito",
      "privacy.read_receipts",
      "notifications.mode",
      "system.auto_lock_minutes",
      "media.save_to_device",
      "notifications.sound",
    ] as const) {
      expect(merged[key], key).toEqual(PREFERENCE_DEFAULTS[key]);
    }
  });

  it("skips NaN, blank strings and inherited properties", () => {
    const merged = mergePreferences({
      "system.auto_lock_minutes": Number.NaN,
      "system.update_channel": "   ",
    });
    expect(merged["system.auto_lock_minutes"]).toBe(
      PREFERENCE_DEFAULTS["system.auto_lock_minutes"],
    );
    expect(merged["system.update_channel"]).toBe(
      PREFERENCE_DEFAULTS["system.update_channel"],
    );
  });
});

describe("incognito gating", () => {
  const off = mergePreferences({});
  const on = mergePreferences({ "privacy.incognito": true });

  it("pauses read receipts and typing indicators only", () => {
    expect(preferenceDisabledByIncognito(on, "privacy.read_receipts")).toBe(true);
    expect(preferenceDisabledByIncognito(on, "privacy.typing_indicators")).toBe(
      true,
    );
    expect(preferenceDisabledByIncognito(on, "privacy.incognito")).toBe(false);
    expect(preferenceDisabledByIncognito(on, "notifications.sound")).toBe(false);
  });

  it("does nothing while incognito is off", () => {
    for (const key of PREFERENCE_KEYS) {
      expect(preferenceDisabledByIncognito(off, key), key).toBe(false);
    }
  });
});

describe("preference groups", () => {
  it("covers every server key exactly once", () => {
    const grouped = PREFERENCE_GROUPS.flatMap((group) => group.keys);
    expect(grouped).toHaveLength(PREFERENCE_KEYS.length);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual([...PREFERENCE_KEYS].sort());
  });

  it("uses the six documented groups in order", () => {
    expect(PREFERENCE_GROUPS.map((group) => group.id)).toEqual([
      "privacy",
      "archive",
      "media",
      "messaging",
      "notifications",
      "system",
    ]);
  });

  it("puts every key under the group its prefix names", () => {
    for (const group of PREFERENCE_GROUPS) {
      for (const key of group.keys) {
        expect(key.startsWith(`${group.id}.`), key).toBe(true);
      }
    }
  });

  it("keeps the custom emoji palette custom-rendered in the messaging group", () => {
    const messaging = PREFERENCE_GROUPS.find((group) => group.id === "messaging");
    expect(messaging?.keys).toContain("messaging.custom_emoji_palette");
    expect(preferenceControl("messaging.custom_emoji_palette")).toBe("custom");
    expect(PREFERENCE_OPTIONS["messaging.custom_emoji_palette"]).toBeUndefined();
  });

  it("keeps the WhatsApp read-receipt opt-in in the privacy group", () => {
    const privacy = PREFERENCE_GROUPS.find((group) => group.id === "privacy");
    expect(privacy?.keys).toContain("privacy.whatsapp_read_receipts");
    expect(hasPreferenceHint("privacy.whatsapp_read_receipts")).toBe(true);
    expect(preferenceControl("privacy.whatsapp_read_receipts")).toBe("switch");
  });
});

describe("WhatsApp read-receipt preference", () => {
  it("starts off and keeps only a real boolean", () => {
    expect(mergePreferences({})["privacy.whatsapp_read_receipts"]).toBe(false);
    expect(
      mergePreferences({ "privacy.whatsapp_read_receipts": true })[
        "privacy.whatsapp_read_receipts"
      ],
    ).toBe(true);
    expect(
      mergePreferences({ "privacy.whatsapp_read_receipts": "yes" })[
        "privacy.whatsapp_read_receipts"
      ],
    ).toBe(false);
  });

  it("sends the one-key patch the switch builds", () => {
    expect(preferencePatch("privacy.whatsapp_read_receipts", true)).toEqual({
      "privacy.whatsapp_read_receipts": true,
    });
    expect(preferencePatch("privacy.whatsapp_read_receipts", false)).toEqual({
      "privacy.whatsapp_read_receipts": false,
    });
  });
});

describe("control and option metadata", () => {
  it("derives one control per key from the default's type", () => {
    expect(preferenceControl("privacy.incognito")).toBe("switch");
    expect(preferenceControl("system.auto_lock_minutes")).toBe("number");
    expect(preferenceControl("media.auto_download")).toBe("choice");
    // Every choice key must have options; every other key must not.
    for (const key of PREFERENCE_KEYS) {
      const options = PREFERENCE_OPTIONS[key];
      if (preferenceControl(key) === "choice") {
        expect(options?.length, key).toBeGreaterThan(1);
      } else {
        expect(options, key).toBeUndefined();
      }
    }
  });

  it("keeps the documented defaults inside each choice list", () => {
    for (const [key, options] of Object.entries(PREFERENCE_OPTIONS)) {
      if (!options) continue;
      expect(options, key).toContain(
        PREFERENCE_DEFAULTS[key as keyof typeof PREFERENCE_DEFAULTS],
      );
    }
  });

  it("marks only the keys that carry an explainer", () => {
    expect(hasPreferenceHint("archive.confirm_reveal")).toBe(true);
    expect(hasPreferenceHint("media.save_to_device")).toBe(false);
    expect(hasPreferenceHint("notifications.sound")).toBe(false);
  });
});

describe("auto-lock clamping", () => {
  it("keeps values inside the server range", () => {
    expect(clampAutoLockMinutes(-5)).toBe(0);
    expect(clampAutoLockMinutes(0)).toBe(0);
    expect(clampAutoLockMinutes(60)).toBe(60);
    expect(clampAutoLockMinutes(9999)).toBe(1440);
    expect(clampAutoLockMinutes(14.6)).toBe(15);
  });

  it("falls back to the default for a non-number", () => {
    expect(clampAutoLockMinutes(Number.NaN)).toBe(
      PREFERENCE_DEFAULTS["system.auto_lock_minutes"],
    );
  });
});

describe("media data-saver preference controls", () => {
  it("enables the media keys this client enforces instead of greying them out", () => {
    expect(preferencePending("media.auto_download")).toBe(false);
    expect(preferencePending("media.save_to_device")).toBe(false);
    // Keys still owned by other clients stay marked pending.
    expect(preferencePending("archive.keep_deleted")).toBe(true);
  });
});
