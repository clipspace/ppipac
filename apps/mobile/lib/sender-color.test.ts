import { describe, expect, it } from "vitest";

import { SENDER_COLOR_SLOTS, senderColor, senderColorIndex } from "./sender-color";

describe("group sender colour", () => {
  it("uses the single M3 primary role token, never a per-person palette", () => {
    expect(SENDER_COLOR_SLOTS).toBe(1);
    for (const id of ["15550001@s.whatsapp.net", "alice", ""]) {
      expect(senderColorIndex(id)).toBe(0);
    }
    for (const id of ["15550001@s.whatsapp.net", "alice", "", null, undefined]) {
      expect(senderColor(id, "light", "#6750A4")).toBe("#6750A4");
      expect(senderColor(id, "dark", "#D0BCFF")).toBe("#D0BCFF");
    }
  });
});
