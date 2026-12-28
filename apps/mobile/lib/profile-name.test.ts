import { describe, expect, it } from "vitest";

import type { MessagePages } from "./message-cache";
import {
  displayNameFailure,
  displayNameInput,
  displayNameTooLong,
  parseUserUpdated,
  renameInChatRows,
  renameParticipant,
  renameSenderInPages,
  shownName,
  supportsDisplayName,
  type ProfileUser,
} from "./profile-name";
import type { ChatRow } from "./types";

const me = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
const event = { user_id: bob, username: "bob", display_name: "Bobby" };

function row(over: Record<string, unknown> = {}, last: unknown = null): ChatRow {
  return {
    chat: {
      id: "c1",
      source: "local",
      kind: "direct",
      title: "bob",
      remote_id: `ppipac:dm:${me}:${bob}`,
      ...over,
    },
    last_message: last,
  } as unknown as ChatRow;
}

describe("display name", () => {
  it("falls back to the login name and spots an older server", () => {
    const base = { username: "ann" } as ProfileUser;
    expect(supportsDisplayName(base)).toBe(false);
    expect(supportsDisplayName({ ...base, display_name: null })).toBe(true);
    expect(supportsDisplayName(null)).toBe(false);
    expect(shownName({ username: "ann", display_name: null })).toBe("ann");
    expect(shownName({ username: "ann", display_name: "Anna" })).toBe("Anna");
  });

  it("clears a blank name and counts characters, not code units", () => {
    expect(displayNameInput("   ")).toBeNull();
    expect(displayNameInput(" Anna ")).toBe("Anna");
    expect(displayNameTooLong("🙂".repeat(40))).toBe(false);
    expect(displayNameTooLong("a".repeat(41))).toBe(true);
  });

  it("tells the server's refusals apart", () => {
    expect(displayNameFailure({ status: 400, code: "invalid_display_name" })).toBe(
      "invalid",
    );
    expect(displayNameFailure({ status: 409, code: "reserved_display_name" })).toBe(
      "reserved",
    );
    expect(displayNameFailure({ status: 404, code: "not_found" })).toBe(
      "unsupported",
    );
    expect(displayNameFailure(new Error("x"))).toBe("other");
  });

  it("reads the live event and rejects a damaged one", () => {
    expect(parseUserUpdated(event)).toEqual(event);
    expect(parseUserUpdated({ ...event, display_name: "" })?.display_name).toBeNull();
    expect(parseUserUpdated({ user_id: bob })).toBeNull();
    expect(parseUserUpdated(null)).toBeNull();
  });
});

describe("live rename", () => {
  it("renames the peer's room and last message", () => {
    const [next] = renameInChatRows(
      [row({}, { sender_id: bob, sender_name: "bob" })],
      event,
      me,
    );
    expect(next?.chat.title).toBe("Bobby");
    expect(next?.last_message?.sender_name).toBe("Bobby");
  });

  it("follows a second rename and goes back to the login name", () => {
    const rows = [row({ title: "Bobby" })];
    const cleared = { ...event, display_name: null };
    expect(renameInChatRows(rows, cleared, me, ["Bobby"])[0]?.chat.title).toBe("bob");
  });

  it("leaves own labels, other sources and unrelated rooms alone", () => {
    const rows = [
      row({ title: "Best friend" }),
      row({ source: "whatsapp" }),
      row({ remote_id: `ppipac:dm:${me}:someone-else` }),
      row({ kind: "group", remote_id: "ppipac:lobby" }),
    ];
    expect(renameInChatRows(rows, event, me)).toBe(rows);
  });

  it("does not retitle rooms when the change is one's own", () => {
    const rows = [row()];
    expect(
      renameInChatRows(rows, { ...event, user_id: me, username: "bob" }, me),
    ).toBe(rows);
  });

  it("renames only that sender's messages and membership", () => {
    const data = {
      pages: [
        {
          messages: [
            { id: "1", sender_id: bob, sender_name: "bob" },
            { id: "2", sender_id: me, sender_name: "ann" },
          ],
        },
      ],
      pageParams: [null],
    } as unknown as MessagePages;
    const next = renameSenderInPages(data, bob, "Bobby");
    expect(next.pages[0]?.messages.map((message) => message.sender_name)).toEqual([
      "Bobby",
      "ann",
    ]);
    expect(renameSenderInPages(next, bob, "Bobby")).toBe(next);
    const members = [{ id: bob, name: "bob", phone_number: null, admin: null }];
    expect(renameParticipant(members, bob, "Bobby")[0]?.name).toBe("Bobby");
    expect(renameParticipant(members, me, "Ann")).toBe(members);
  });
});
