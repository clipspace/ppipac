import { beforeAll, describe, expect, it } from "vitest";

import { loadAllDictionaries, translate, type TranslationKey } from "./i18n/locales";
import {
  detectSystemActivity,
  isGenericSystemPlaceholder,
  isHiddenSystemMessage,
  isReactionOnlySystemText,
  resolveSystemMessage,
  sanitizeSystemText,
  type SystemMessageLike,
} from "./system-message";

beforeAll(async () => {
  await loadAllDictionaries();
});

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
    ]) {
      expect(isGenericSystemPlaceholder(text), text).toBe(true);
      expect(isHiddenSystemMessage(system({ text })), text).toBe(true);
    }
  });

  it("recognises other no-op placeholders without hiding real notices", () => {
    for (const text of [
      "System notice",
      "  notice  ",
      "Conversation updated.",
      "[Unsupported Snapchat message]",
      "",
      "   ",
      "❤️",
      "TypeError: cannot read properties",
      "    at foo (file.ts:12:4)",
      "/home/jachym/secret/stack.txt",
      "C:\\Users\\me\\AppData\\file.log",
    ]) {
      expect(isHiddenSystemMessage(system({ text })), text).toBe(true);
    }
    expect(isHiddenSystemMessage(system({ text: "Alice joined" }))).toBe(false);
    expect(isHiddenSystemMessage(system({ text: "A message was pinned" }))).toBe(false);
    expect(isHiddenSystemMessage(system({ text: null }))).toBe(true);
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

  it("matches the reaction-only rule used by mobile", () => {
    expect(isReactionOnlySystemText("❤️")).toBe(true);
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
    expect(isHiddenSystemMessage(
      system({
        text: "Chat updated.",
        raw_metadata: { activity_type: "member_joined", actor_name: "Alice" },
      }),
    )).toBe(false);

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

  it("resolves bridge activity ids through participant names without leaking ids", () => {
    const names = new Map([
      ["ig-actor", "Alice"],
      ["ig-target", "Bob"],
    ]);
    const joined = resolveSystemMessage(
      system({
        text: "Chat updated.",
        raw_metadata: {
          activity_type: "member_joined",
          activity_actor_ids: ["ig-actor"],
        },
      }),
      tr("en"),
      { names },
    );
    expect(joined.text).toBe("Alice joined the group");

    const added = resolveSystemMessage(
      system({
        text: "Chat updated.",
        raw_metadata: {
          activity_type: "member_added",
          activity_actor_ids: ["ig-actor"],
          activity_target_ids: ["ig-target"],
        },
      }),
      tr("en"),
      { names },
    );
    expect(added.text).toBe("Alice added Bob");
    expect(added.activity).toBe("memberAdded");

    const czechAdded = resolveSystemMessage(
      system({
        raw_metadata: {
          activity_type: "member_added",
          actor_name: "Alice",
          target_name: "Bob",
        },
      }),
      tr("cs"),
    );
    expect(czechAdded.text).toBe("Alice přidal Bob");

    const unresolved = resolveSystemMessage(
      system({
        sender_id: "thread-id",
        sender_name: "Group title",
        raw_metadata: {
          activity_type: "member_joined",
          activity_actor_ids: ["ig-unknown"],
        },
      }),
      tr("en"),
      { names },
    );
    expect(unresolved.text).toBe("Someone joined the group");
  });

  it("maps nickname and call activities too", () => {
    const nickname = resolveSystemMessage(
      system({
        raw_metadata: { activity_type: "nickname_changed", actor_name: "Alice" },
      }),
      tr("en"),
    );
    expect(nickname.activity).toBe("nicknameChanged");
    expect(nickname.text).toBe("Alice changed the chat nickname");
    expect(nickname.icon).toBe("edit");

    const call = resolveSystemMessage(
      system({ raw_metadata: { activity_type: "call", sender_name: "Bob" } }),
      tr("cs"),
    );
    expect(call.activity).toBe("call");
    expect(call.text).toBe("Bob volal");
    expect(call.icon).toBe("phone");
  });

  it("supports every mapped activity and nested metadata shapes", () => {
    const cases: Array<[Record<string, unknown>, string, string]> = [
      [{ activity: { type: "title_changed", actor: "Alice" } }, "titleChanged", "edit"],
      [{ action_log: { type: "photo_changed" }, actor_name: "Bob" }, "photoChanged", "image"],
      [
        { system: { action: "disappearing_timer_changed" }, sender_name: "Alice" },
        "disappearingChanged",
        "clock",
      ],
      [{ event: "message_pinned", actor: { name: "Bob" } }, "pinnedMessage", "pin"],
      [{ activity_type: "theme_changed", sender_name: "Alice" }, "themeChanged", "sliders"],
      [{ system_type: "group_created", sender_name: "Alice" }, "created", "chat"],
    ];
    for (const [raw_metadata, activity, icon] of cases) {
      const resolved = resolveSystemMessage(system({ raw_metadata }), tr("en"));
      expect(resolved.activity, JSON.stringify(raw_metadata)).toBe(activity);
      expect(resolved.icon, JSON.stringify(raw_metadata)).toBe(icon);
      expect(resolved.hidden, JSON.stringify(raw_metadata)).toBe(false);
    }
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
      detectSystemActivity(system({ raw_metadata: { item_type: "action_log" } })),
    ).toBeNull();
  });
});
