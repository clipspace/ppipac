//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";
import type { ChatParticipant } from "@ppipac/contracts";

import {
  groupAdminRole,
  groupMemberActionLabel,
  groupMemberActions,
  groupSelfIds,
  isGroupAdminRole,
} from "./beta";

function member(
  id: string,
  admin: ChatParticipant["admin"] = null,
  phone: string | null = null,
  name: string | null = null,
): ChatParticipant {
  return { id, admin, phone_number: phone, name };
}

const ME = "+420 777 123 456";
const SELF = "420777123456@s.whatsapp.net";
const GROUP: ChatParticipant[] = [
  member("420111111111@s.whatsapp.net", "superadmin", "+420111111111", "Owner"),
  member(SELF, "admin", ME, "Me"),
  member("420222222222@s.whatsapp.net", "admin", "+420222222222", "Second admin"),
  member("420333333333@s.whatsapp.net", null, "+420333333333", "Plain member"),
];

describe("group self ids", () => {
  it("lists the JID and the bare digits for a phone number", () => {
    expect(groupSelfIds(ME)).toEqual(["420777123456@s.whatsapp.net", "420777123456"]);
  });

  it("is empty when the phone number is unknown", () => {
    expect(groupSelfIds(null)).toEqual([]);
    expect(groupSelfIds("")).toEqual([]);
    expect(groupSelfIds("not a number")).toEqual([]);
  });
});

describe("group admin role", () => {
  it("reads the stored role of the signed-in member", () => {
    expect(groupAdminRole(GROUP, groupSelfIds(ME))).toBe("admin");
    expect(groupAdminRole(GROUP, groupSelfIds("+420 111 111 111"))).toBe(
      "superadmin",
    );
    expect(groupAdminRole(GROUP, groupSelfIds("+420 333 333 333"))).toBeNull();
  });

  it("matches by phone number when the stored id is not a JID", () => {
    const participants = [member("someone-else", "admin", ME, "Me")];
    expect(groupAdminRole(participants, groupSelfIds(ME))).toBe("admin");
  });

  it("offers nothing when the viewer cannot be identified", () => {
    expect(groupAdminRole(GROUP, [])).toBeNull();
    expect(isGroupAdminRole(null)).toBe(false);
    expect(isGroupAdminRole("superadmin")).toBe(true);
  });
});

describe("group member menu", () => {
  it("promotes a plain member and never touches the owner or yourself", () => {
    expect(
      groupMemberActions({
        participant: GROUP[3]!,
        selfIds: groupSelfIds(ME),
        selfRole: "admin",
      }),
    ).toEqual(["promote", "remove"]);
    expect(
      groupMemberActions({
        participant: GROUP[0]!,
        selfIds: groupSelfIds(ME),
        selfRole: "admin",
      }),
    ).toEqual([]);
    expect(
      groupMemberActions({
        participant: GROUP[1]!,
        selfIds: groupSelfIds(ME),
        selfRole: "admin",
      }),
    ).toEqual([]);
  });

  it("demotes another admin instead of promoting again", () => {
    expect(
      groupMemberActions({
        participant: GROUP[2]!,
        selfIds: groupSelfIds(ME),
        selfRole: "admin",
      }),
    ).toEqual(["demote", "remove"]);
  });

  it("is empty for a normal member", () => {
    expect(
      groupMemberActions({
        participant: GROUP[2]!,
        selfIds: groupSelfIds(ME),
        selfRole: null,
      }),
    ).toEqual([]);
  });

  it("labels every action", () => {
    expect(groupMemberActionLabel("promote")).toBe("Make admin");
    expect(groupMemberActionLabel("demote")).toBe("Remove admin");
    expect(groupMemberActionLabel("remove")).toBe("Remove from group");
  });
});
