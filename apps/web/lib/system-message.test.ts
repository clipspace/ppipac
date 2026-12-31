import { describe, expect, it } from "vitest";

import { translate, type TranslationKey } from "@/lib/i18n/locales";
import {
  detectSystemActivity,
  isGenericSystemPlaceholder,
  isHiddenSystemMessage,
  isReactionOnlySystemText,
  resolveSystemMessage,
  sanitizeSystemText,
  type SystemMessageLike,
} from "@/lib/system-message";

function system(
  overrides: Partial<SystemMessageLike> = {},
): SystemMessageLike {
  return {
    kind: "system",
    text: "Alice joined the group",
    raw_metadata: null,
    ...overrides,
  };
}

function tr(locale: "en" | "cs") {
  return (key: TranslationKey, params?: Record<string, string | number>) =>
    translate(locale, key, params);
}

describe("generic system placeholders", () => {
  it("recognises the legacy Chat updated fallback in all its variants", () => {
    for (const text of [
      "Chat updated.",
      "Chat updated",
      "  CHAT UPDATED!!!  ",
      "Chat updated...",
      "chat updated,",
      "Chat updated.\n",
      "(Chat updated!)",
      "Chat updated。",
    ]) {
      expect(isGenericSystemPlaceholder(text), text).toBe(true);
      expect(isHiddenSystemMessage(system({ text })), text).toBe(true);
    }
  });

  it("recognises other no-op placeholders without hiding real notices", () => {
    for (const text of [
      "Thread updated.",
      "Updated chat",
      "Chat settings updated:",
      "Chat has been updated",
      "Conversation settings updated",
      "System notice",
      "  notice  ",
      "Conversation updated.",
      "[Unsupported Snapchat message]",
      "[xma_clip message]",
      "[object Object]",
      "",
      "   ",
      "❤️",
      "TypeError: cannot read properties",
      "    at foo (file.ts:12:4)",
    ]) {
      expect(isHiddenSystemMessage(system({ text })), text).toBe(true);
    }
    expect(isHiddenSystemMessage(system({ text: "Alice joined" }))).toBe(false);
    expect(isHiddenSystemMessage(system({ text: "A message was pinned" }))).toBe(false);
    expect(isHiddenSystemMessage(system({ text: "chat updated by Alice" }))).toBe(false);
    expect(isHiddenSystemMessage(system({ text: null }))).toBe(true);
    expect(isHiddenSystemMessage(system({ text: "   " }))).toBe(true);
  });

  it("keeps the view-once media stub for the media card", () => {
    expect(
      isHiddenSystemMessage(
        system({ text: "View-once media", view_once: true }),
      ),
    ).toBe(false);
  });

  it("never touches non-system messages", () => {
    expect(isHiddenSystemMessage({ kind: "text", text: "Chat updated." })).toBe(
      false,
    );
    expect(isHiddenSystemMessage({ kind: "call", text: "Chat updated." })).toBe(
      false,
    );
  });

  it("matches the reaction-only rule", () => {
    expect(isReactionOnlySystemText("❤️")).toBe(true);
    expect(isReactionOnlySystemText("🔥🔥")).toBe(true);
    expect(isReactionOnlySystemText("You joined the group")).toBe(false);
  });
});

describe("resolving meaningful system messages", () => {
  it("hides generic placeholders and missing text", () => {
    expect(
      resolveSystemMessage(system({ text: "Chat updated." }), tr("en")).hidden,
    ).toBe(true);
    expect(resolveSystemMessage(system({ text: "" }), tr("en")).hidden).toBe(
      true,
    );
    expect(resolveSystemMessage(system({ text: null }), tr("en")).hidden).toBe(
      true,
    );
    expect(
      resolveSystemMessage(
        system({
          text: "Chat updated.",
          raw_metadata: { activity_type: "unknown", activity_actor_ids: ["7"] },
        }),
        tr("en"),
      ).hidden,
    ).toBe(true);
  });

  it("sanitises unknown real system text into one concise line", () => {
    const resolved = resolveSystemMessage(
      system({ text: "  Alice \n\t changed   the subject  " }),
      tr("en"),
    );
    expect(resolved.hidden).toBe(false);
    expect(resolved.text).toBe("Alice changed the subject");
    expect(resolved.icon).toBeNull();
    expect(resolved.activity).toBeNull();

    const unsafe = resolveSystemMessage(
      system({ text: "  Hello\u0000\u202e world \u2066\u200b!  " }),
      tr("en"),
    );
    expect(unsafe.text).toBe("Hello world !");
    expect(unsafe.text).not.toMatch(/[\u0000\u202e\u2066\u200b]/u);

    const long = " x ".repeat(300);
    const bounded = sanitizeSystemText(long);
    expect(bounded.length).toBeLessThanOrEqual(200);
    expect(bounded.endsWith("…")).toBe(true);
  });

  it("localises the WhatsApp waiting stand-in", () => {
    const resolved = resolveSystemMessage(
      system({ text: "Waiting for this message. This may take a while. Learn more." }),
      tr("cs"),
    );
    expect(resolved.hidden).toBe(false);
    expect(resolved.text).toBe(translate("cs", "message.whatsappWaitingNotice"));
    expect(
      resolveSystemMessage(
        system({ text: "Waiting for this message. Learn more" }),
        tr("en"),
      ).text,
    ).toBe(translate("en", "message.whatsappWaitingNotice"));
  });

  it("maps structured activity types to localised copy with an actor", () => {
    const joined = resolveSystemMessage(
      system({
        text: "Chat updated.",
        raw_metadata: { activity_type: "member_joined", actor_name: "Alice" },
      }),
      tr("en"),
    );
    expect(joined).toEqual({
      hidden: false,
      text: "Alice joined the group",
      icon: "users",
      activity: "memberJoined",
    });
    expect(
      isHiddenSystemMessage(
        system({
          text: "Chat updated.",
          raw_metadata: { activity_type: "member_joined", actor_name: "Alice" },
        }),
      ),
    ).toBe(false);

    const czech = resolveSystemMessage(
      system({
        raw_metadata: { activity_type: "member_joined", actor_name: "Alice" },
      }),
      tr("cs"),
    );
    expect(czech.text).toBe("Alice se přidal do skupiny");

    const left = resolveSystemMessage(
      system({
        raw_metadata: { system_type: "member-left", sender_name: "Bob" },
      }),
      tr("en"),
    );
    expect(left.text).toBe("Bob left the group");
    expect(left.icon).toBe("users");
  });

  it("interpolates the target for member_added activities", () => {
    const withTarget = resolveSystemMessage(
      system({
        raw_metadata: {
          activity_type: "member_added",
          actor_name: "Alice",
          target_name: "Bob",
        },
      }),
      tr("en"),
    );
    expect(withTarget.activity).toBe("memberAdded");
    expect(withTarget.text).toBe("Alice added Bob to the group");

    const czech = resolveSystemMessage(
      system({
        raw_metadata: {
          activity_type: "member_added",
          actor_name: "Alice",
          target_name: "Bob",
        },
      }),
      tr("cs"),
    );
    expect(czech.text).toBe("Alice přidal Bob do skupiny");

    const nestedTarget = resolveSystemMessage(
      system({
        raw_metadata: {
          activity_type: "member_added",
          actor: { name: "Alice" },
          target: { display_name: "Bob" },
        },
      }),
      tr("en"),
    );
    expect(nestedTarget.text).toBe("Alice added Bob to the group");

    expect(
      resolveSystemMessage(
        system({
          raw_metadata: { activity_type: "member_added", actor_name: "Alice" },
        }),
        tr("en"),
      ).text,
    ).toBe("Alice added someone to the group");
    expect(
      resolveSystemMessage(
        system({
          raw_metadata: { activity_type: "member_added", actor_name: "Alice" },
        }),
        tr("cs"),
      ).text,
    ).toBe("Alice přidal někoho do skupiny");
  });

  it("supports every action-log activity and nested metadata shape", () => {
    const cases: Array<[Record<string, unknown>, string, string, string]> = [
      [{ activity: { type: "title_changed", actor: "Alice" } }, "titleChanged", "edit", "Alice changed the chat title"],
      [{ action_log: { type: "photo_changed" }, actor_name: "Bob" }, "photoChanged", "image", "Bob changed the chat photo"],
      [
        { system: { action: "disappearing_timer_changed" }, sender_name: "Alice" },
        "disappearingChanged",
        "clock",
        "Alice changed the disappearing messages timer",
      ],
      [{ event: "message_pinned", actor: { name: "Bob" } }, "pinnedMessage", "pin", "Bob pinned a message"],
      [{ activity_type: "theme_changed", sender_name: "Alice" }, "themeChanged", "sliders", "Alice changed the chat theme"],
      [{ activity_type: "nickname_changed", sender_name: "Alice" }, "nicknameChanged", "edit", "Alice changed the chat nickname"],
      [{ system_type: "group_created", sender_name: "Alice" }, "created", "chat", "Alice created the group"],
      [{ activity_type: "call", actor_name: "Bob" }, "call", "phone", "Bob started a call"],
      [{ activity_type: "member_left", actor_name: "Bob" }, "memberLeft", "users", "Bob left the group"],
    ];
    for (const [raw_metadata, activity, icon, text] of cases) {
      const resolved = resolveSystemMessage(system({ raw_metadata }), tr("en"));
      expect(resolved.activity, JSON.stringify(raw_metadata)).toBe(activity);
      expect(resolved.icon, JSON.stringify(raw_metadata)).toBe(icon);
      expect(resolved.text, JSON.stringify(raw_metadata)).toBe(text);
      expect(resolved.hidden, JSON.stringify(raw_metadata)).toBe(false);
    }
    expect(
      detectSystemActivity(system({ raw_metadata: { item_type: "action_log" } })),
    ).toBeNull();
  });

  it("uses the localised unknown actor when metadata has no actor", () => {
    expect(
      resolveSystemMessage(
        system({ raw_metadata: { activity_type: "member_left" } }),
        tr("en"),
      ).text,
    ).toBe("Someone left the group");
    expect(
      resolveSystemMessage(
        system({ raw_metadata: { activity_type: "member_left" } }),
        tr("cs"),
      ).text,
    ).toBe("Někdo opustil skupinu");
    expect(
      resolveSystemMessage(
        system({
          raw_metadata: {
            activity_type: "member_joined",
            activity_actor_ids: ["7"],
          },
        }),
        tr("en"),
      ).text,
    ).toBe("Someone joined the group");
  });

  it("sanitises and bounds actor and target names", () => {
    const longName = "A".repeat(150);
    const resolved = resolveSystemMessage(
      system({
        raw_metadata: {
          activity_type: "member_added",
          actor_name: `  Alice\u0000\u202e ${longName}  `,
          target_name: "  Bob\n\t ",
        },
      }),
      tr("en"),
    );
    expect(resolved.text).toContain("Alice ");
    expect(resolved.text).not.toMatch(/[\u0000\u202e\n\t]/u);
    expect(resolved.text).toContain("Bob");
    expect(resolved.text).toContain("…");
    expect(resolved.text.length).toBeLessThanOrEqual(200);
  });
});
