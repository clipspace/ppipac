//Co-created by ai DeepSeek V4.1 Flash 1017

import { describe, expect, it } from "vitest";

import {
  PREFERENCE_DEFAULTS,
  PREFERENCE_KEYS,
  type PreferenceKey,
  type UserPreferences,
} from "@ppipac/contracts";

import {
  mentionsUsername,
  mergePreferences,
  PREFERENCE_ENUM_OPTIONS,
  PREFERENCE_GROUPS,
  preferenceDisabledByIncognito,
  shouldShowInAppNotification,
} from "./preferences";

function preferences(patch: Partial<UserPreferences>): UserPreferences {
  return { ...PREFERENCE_DEFAULTS, ...patch };
}

describe("mergePreferences", () => {
  it("returns the defaults for non-object payloads", () => {
    for (const input of [null, undefined, 42, "privacy.incognito", [], true]) {
      expect(mergePreferences(input)).toEqual(PREFERENCE_DEFAULTS);
    }
  });

  it("returns the defaults for an empty object", () => {
    expect(mergePreferences({})).toEqual(PREFERENCE_DEFAULTS);
  });

  it("keeps known keys with valid values", () => {
    const merged = mergePreferences({
      "privacy.incognito": true,
      "archive.confirm_reveal": false,
      "notifications.mode": "mentions",
      "system.auto_lock_minutes": 30,
    });
    expect(merged["privacy.incognito"]).toBe(true);
    expect(merged["archive.confirm_reveal"]).toBe(false);
    expect(merged["notifications.mode"]).toBe("mentions");
    expect(merged["system.auto_lock_minutes"]).toBe(30);
    // Untouched keys keep their default.
    expect(merged["media.auto_download"]).toBe(PREFERENCE_DEFAULTS["media.auto_download"]);
  });

  it("drops unknown keys instead of copying them through", () => {
    const merged = mergePreferences({
      "privacy.incognito": true,
      "privacy.receipts_v2": true,
      "totally.unknown": "value",
    });
    expect(merged).toEqual({
      ...PREFERENCE_DEFAULTS,
      "privacy.incognito": true,
    });
    expect("privacy.receipts_v2" in merged).toBe(false);
    expect("totally.unknown" in merged).toBe(false);
  });

  it("falls back to the default when a value has the wrong type", () => {
    const merged = mergePreferences({
      "privacy.read_receipts": "no",
      "privacy.incognito": 1,
      "archive.keep_deleted": "true",
      "archive.confirm_reveal": "false",
      "media.auto_download": true,
      "notifications.sound": [],
      "system.auto_lock_minutes": "15",
      "system.update_channel": 2,
    });
    expect(merged["privacy.read_receipts"]).toBe(
      PREFERENCE_DEFAULTS["privacy.read_receipts"],
    );
    expect(merged["privacy.incognito"]).toBe(false);
    expect(merged["archive.keep_deleted"]).toBe(true);
    expect(merged["archive.confirm_reveal"]).toBe(true);
    expect(merged["media.auto_download"]).toBe("wifi");
    expect(merged["notifications.sound"]).toBe(true);
    expect(merged["system.auto_lock_minutes"]).toBe(15);
    expect(merged["system.update_channel"]).toBe("beta");
  });

  it("rejects non-finite numbers and blank strings", () => {
    const merged = mergePreferences({
      "system.auto_lock_minutes": Number.NaN,
      "notifications.mode": "   ",
    });
    expect(merged["system.auto_lock_minutes"]).toBe(
      PREFERENCE_DEFAULTS["system.auto_lock_minutes"],
    );
    expect(merged["notifications.mode"]).toBe("all");
  });

  it("keeps any custom emoji palette JSON text and its empty default", () => {
    const palette = JSON.stringify({
      enabled: true,
      quick: ["👍"],
      emojis: ["🔥"],
    });
    const merged = mergePreferences({
      "messaging.custom_emoji_palette": palette,
    });
    expect(merged["messaging.custom_emoji_palette"]).toBe(palette);

    const cleared = mergePreferences({
      "messaging.custom_emoji_palette": "",
    });
    expect(cleared["messaging.custom_emoji_palette"]).toBe("");

    const wrongType = mergePreferences({
      "messaging.custom_emoji_palette": { enabled: true },
    });
    expect(wrongType["messaging.custom_emoji_palette"]).toBe("");
  });

  it("does not mutate the shared defaults object", () => {
    const merged = mergePreferences({ "privacy.incognito": true });
    expect(merged).not.toBe(PREFERENCE_DEFAULTS);
    expect(PREFERENCE_DEFAULTS["privacy.incognito"]).toBe(false);
  });

  it("returns a value for every contract key", () => {
    const merged = mergePreferences({
      "archive.confirm_reveal": false,
      "messaging.rules": false,
    });
    for (const key of PREFERENCE_KEYS) {
      expect(merged[key], key).toBeDefined();
      expect(typeof merged[key], key).toBe(typeof PREFERENCE_DEFAULTS[key]);
    }
  });
});

describe("preferenceDisabledByIncognito", () => {
  it("gates read receipts and typing indicators while incognito is on", () => {
    const values = preferences({ "privacy.incognito": true });
    expect(preferenceDisabledByIncognito(values, "privacy.read_receipts")).toBe(
      true,
    );
    expect(
      preferenceDisabledByIncognito(values, "privacy.typing_indicators"),
    ).toBe(true);
  });

  it("leaves everything enabled while incognito is off", () => {
    const values = preferences({ "privacy.incognito": false });
    for (const key of PREFERENCE_KEYS) {
      expect(preferenceDisabledByIncognito(values, key), key).toBe(false);
    }
  });

  it("does not gate unrelated privacy or archive toggles", () => {
    const values = preferences({ "privacy.incognito": true });
    expect(preferenceDisabledByIncognito(values, "privacy.incognito")).toBe(
      false,
    );
    expect(preferenceDisabledByIncognito(values, "archive.keep_deleted")).toBe(
      false,
    );
    expect(preferenceDisabledByIncognito(values, "media.save_to_device")).toBe(
      false,
    );
  });
});

describe("PREFERENCE_GROUPS", () => {
  it("lists the six groups in display order", () => {
    expect(PREFERENCE_GROUPS.map((group) => group.id)).toEqual([
      "privacy",
      "archive",
      "media",
      "messaging",
      "notifications",
      "system",
    ]);
  });

  it("covers every contract key exactly once", () => {
    const grouped = PREFERENCE_GROUPS.flatMap((group) => group.keys);
    expect(grouped.slice().sort()).toEqual([...PREFERENCE_KEYS].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
  });

  it("keeps every key in the group its prefix names", () => {
    for (const group of PREFERENCE_GROUPS) {
      for (const key of group.keys) {
        expect(key.split(".")[0], key).toBe(group.id);
      }
    }
  });
});

describe("PREFERENCE_ENUM_OPTIONS", () => {
  it("only lists enum keys and always includes their default", () => {
    for (const [key, options] of Object.entries(PREFERENCE_ENUM_OPTIONS) as [
      PreferenceKey,
      readonly string[],
    ][]) {
      expect(typeof PREFERENCE_DEFAULTS[key], key).toBe("string");
      expect(options, key).toContain(PREFERENCE_DEFAULTS[key]);
      expect(new Set(options).size, key).toBe(options.length);
    }
  });
});

describe("notification mode", () => {
  it("matches a whole @username and ignores longer names", () => {
    expect(mentionsUsername("hey @ann, look", "ann")).toBe(true);
    expect(mentionsUsername("hey @anna, look", "ann")).toBe(false);
    expect(mentionsUsername("mail ann@example.com", "ann")).toBe(false);
    expect(mentionsUsername("@Ann", "ann")).toBe(true);
  });

  it("respects all, mentions and none", () => {
    expect(shouldShowInAppNotification(preferences({}), "hello", "ann")).toBe(true);
    expect(
      shouldShowInAppNotification(preferences({ "notifications.mode": "none" }), "hello", "ann"),
    ).toBe(false);
    expect(
      shouldShowInAppNotification(
        preferences({ "notifications.mode": "mentions" }),
        "hello",
        "ann",
      ),
    ).toBe(false);
    expect(
      shouldShowInAppNotification(
        preferences({ "notifications.mode": "mentions" }),
        "hi @ann",
        "ann",
      ),
    ).toBe(true);
    // Without a known username the mention mode stays quiet.
    expect(
      shouldShowInAppNotification(
        preferences({ "notifications.mode": "mentions" }),
        "hi @ann",
        null,
      ),
    ).toBe(false);
  });

  it("uses shared mention-self rules with chat context for global mentions mode", () => {
    const mentions = preferences({ "notifications.mode": "mentions" });
    expect(
      shouldShowInAppNotification(mentions, "hello", {
        username: "ann",
        chat: { kind: "direct" },
      }),
    ).toBe(true);
    expect(
      shouldShowInAppNotification(mentions, "hello", {
        username: "ann",
        chat: { kind: "group" },
      }),
    ).toBe(false);
    expect(
      shouldShowInAppNotification(mentions, "hey @all", {
        username: "ann",
        chat: { kind: "group" },
      }),
    ).toBe(true);
    expect(
      shouldShowInAppNotification(mentions, { direction: "incoming", text: "hi" }, {
        username: null,
        identity: { ids: ["420777123456@s.whatsapp.net"] },
        chat: { kind: "group" },
      }),
    ).toBe(false);
    expect(
      shouldShowInAppNotification(
        mentions,
        {
          direction: "incoming",
          text: "hi",
          mentions: [{ token: "420777123456", name: "Ann" }],
        },
        {
          username: null,
          identity: { ids: ["420777123456@s.whatsapp.net"] },
          chat: { kind: "group" },
        },
      ),
    ).toBe(true);
    expect(
      shouldShowInAppNotification(mentions, "ask @ann", {
        username: "ann",
        identity: { names: ["Account display name"] },
        chat: { kind: "group" },
      }),
    ).toBe(true);
  });
});
