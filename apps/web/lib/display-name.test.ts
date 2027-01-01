import { shownName, type Message, type User } from "@ppipac/contracts";
import { describe, expect, it } from "vitest";

import {
  applyUserUpdate,
  displayNameErrorKey,
  displayNameInput,
  displayNameTooLong,
  mentionNames,
  messageSenderName,
  renameSender,
} from "./display-name";

const user: User = {
  id: "u1",
  username: "alice",
  display_name: null,
  storage_mode: "encrypted",
  created_at: "2026-01-01T00:00:00Z",
};

function message(overrides: Partial<Message>): Message {
  return {
    id: "m",
    chat_id: "c",
    direction: "incoming",
    sender_id: "u1",
    sender_name: "alice",
    raw_metadata: null,
    ...overrides,
  } as Message;
}

describe("display name form", () => {
  it("collapses whitespace and treats blank as clearing", () => {
    expect(displayNameInput("  Ada \n Nová ")).toBe("Ada Nová");
    expect(displayNameInput(" \t ")).toBeNull();
  });

  it("counts characters the way the server does", () => {
    expect(displayNameTooLong("🙂".repeat(40))).toBe(false);
    expect(displayNameTooLong("a".repeat(41))).toBe(true);
    expect(displayNameTooLong(`  ${"a".repeat(40)}  `)).toBe(false);
  });

  it("accepts emoji-only names like mobile and keeps them intact", () => {
    expect(displayNameInput("  🥔 ")).toBe("🥔");
    expect(displayNameInput("🌸")).toBe("🌸");
    expect(displayNameTooLong("🥔".repeat(40))).toBe(false);
    expect(displayNameTooLong("🌸".repeat(41))).toBe(true);
    expect(shownName({ ...user, display_name: "🥔" })).toBe("🥔");
  });

  it("explains both refusals and nothing else", () => {
    expect(displayNameErrorKey("invalid_display_name")).toBe("profile.invalid");
    expect(displayNameErrorKey("reserved_display_name")).toBe("profile.reserved");
    expect(displayNameErrorKey("too_many_requests")).toBeNull();
  });
});

describe("shown name", () => {
  it("falls back to the username", () => {
    expect(shownName(user)).toBe("alice");
    expect(shownName({ username: "alice" })).toBe("alice");
    expect(shownName({ ...user, display_name: "Ada" })).toBe("Ada");
  });
});

describe("live rename", () => {
  const data = { user_id: "u1", username: "alice", display_name: "Ada" };

  it("updates only the signed-in user's own record", () => {
    expect(applyUserUpdate(user, data).display_name).toBe("Ada");
    expect(applyUserUpdate(user, data).username).toBe("alice");
    expect(applyUserUpdate(user, { ...data, user_id: "u2" })).toBe(user);
    expect(applyUserUpdate(user, { ...data, display_name: null })).toBe(user);
  });

  it("trims event names and treats a blank event name as cleared", () => {
    expect(applyUserUpdate(user, { ...data, display_name: "  🥔  " }).display_name).toBe(
      "🥔",
    );
    expect(
      applyUserUpdate({ ...user, display_name: "Ada" }, { ...data, display_name: "   " })
        .display_name,
    ).toBeNull();
  });

  it("renames that person's messages and restores the username", () => {
    const list = [message({ id: "1" }), message({ id: "2", sender_id: "u2", sender_name: "bob" })];
    const renamed = renameSender(list, data);
    expect(renamed.map((entry) => entry.sender_name)).toEqual(["Ada", "bob"]);
    expect(renamed[1]).toBe(list[1]);
    expect(renameSender(renamed, data)).toBe(renamed);
    expect(renameSender(renamed, { ...data, display_name: null })[0]?.sender_name).toBe("alice");
    expect(
      renameSender(list, { ...data, display_name: "🌸" })[0]?.sender_name,
    ).toBe("🌸");
  });
});

describe("sender label", () => {
  it("names people in a ppipac room", () => {
    const lobby = { kind: "group", title: "ppipac lobby" } as const;
    expect(messageSenderName(message({ sender_name: "Ada" }), lobby)).toBe("Ada");
    expect(messageSenderName(message({ sender_name: "🥔" }), lobby)).toBe("🥔");
    expect(messageSenderName(message({ sender_name: null }), lobby)).toBe("Someone");
  });

  it("keeps the bridge's name, the direct title and You", () => {
    const direct = { kind: "direct", title: "Ada" } as const;
    expect(
      messageSenderName(message({ raw_metadata: { sender_name: " Kuba " } }), direct),
    ).toBe("Kuba");
    expect(messageSenderName(message({}), direct)).toBe("Ada");
    expect(messageSenderName(message({ direction: "outgoing" }), direct)).toBe("You");
  });
});

it("counts the display name as a mention only on this instance", () => {
  expect(mentionNames("local", "Ada", null)).toEqual(["Ada"]);
  expect(mentionNames("whatsapp", "Ada", "Ada L.")).toEqual(["Ada L."]);
  expect(mentionNames("local", null, null)).toEqual([]);
});
