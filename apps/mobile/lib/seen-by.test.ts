import type { DeliveryStatus } from "@ppipac/contracts";
import { describe, expect, it } from "vitest";

import {
  latestSeenByMessageId,
  readerLabel,
  seenBySummary,
  UNKNOWN_READER,
} from "./seen-by";

function reader(name: string | null, remote_id = "111@s.whatsapp.net") {
  return { name, remote_id };
}

describe("seenBySummary", () => {
  it("says nothing when WhatsApp sent no readers", () => {
    expect(seenBySummary(undefined)).toBeNull();
    expect(seenBySummary([])).toBeNull();
  });

  it("names one reader without a list", () => {
    expect(seenBySummary([reader("Ina")])).toBe("Seen by Ina");
  });

  it("joins two and three readers with 'and'", () => {
    expect(seenBySummary([reader("Ina"), reader("Adam")])).toBe(
      "Seen by Ina and Adam",
    );
    expect(seenBySummary([reader("Ina"), reader("Adam"), reader("Áďa")])).toBe(
      "Seen by Ina, Adam and Áďa",
    );
  });

  it("counts the rest as others", () => {
    const readers = [
      reader("Ina"),
      reader("Adam"),
      reader("Áďa"),
      ...Array.from({ length: 21 }, (_, index) =>
        reader(`Person ${index + 1}`),
      ),
    ];
    expect(seenBySummary(readers)).toBe("Seen by Ina, Adam, Áďa and 21 others");
  });

  it("uses the singular for one other", () => {
    expect(seenBySummary([reader("Ina"), reader("Adam")], 1)).toBe(
      "Seen by Ina and 1 other",
    );
  });
});

describe("readerLabel", () => {
  it("prefers the resolved name", () => {
    expect(readerLabel(reader("Ina"))).toBe("Ina");
  });

  it("falls back to the phone number for a phone JID", () => {
    expect(readerLabel(reader(null, "420777123456@s.whatsapp.net"))).toContain(
      "+420",
    );
  });

  it("never prints a raw LID", () => {
    const label = readerLabel(reader(null, "28183659290703@lid"));
    expect(label).toBe(UNKNOWN_READER);
    expect(label).not.toContain("28183659290703");
  });
});


describe("latestSeenByMessageId", () => {
  const message = (
    id: string,
    direction: "incoming" | "outgoing",
    readers?: ReturnType<typeof reader>[],
    status: DeliveryStatus = "read",
  ) => ({ id, direction, status, reads: readers });

  it("returns null for an empty thread", () => {
    expect(latestSeenByMessageId([])).toBeNull();
  });

  it("returns null when the chat has only incoming messages", () => {
    expect(
      latestSeenByMessageId([
        message("in-2", "incoming", [reader("Ina")]),
        message("in-1", "incoming"),
      ]),
    ).toBeNull();
  });

  it("picks the newest own message with receipts", () => {
    expect(
      latestSeenByMessageId([
        message("out-3", "outgoing", [reader("Ina")]),
        message("out-2", "outgoing", [reader("Ina"), reader("Adam")]),
        message("out-1", "outgoing", [reader("Ina")]),
      ]),
    ).toBe("out-3");
  });

  it("skips newer own messages without readers", () => {
    expect(
      latestSeenByMessageId([
        message("out-3", "outgoing", []),
        message("out-2", "outgoing", [reader("Ina"), reader("Adam")]),
        message("out-1", "outgoing", [reader("Ina")]),
      ]),
    ).toBe("out-2");
  });

  it("still picks an earlier own message when the last message is incoming", () => {
    expect(
      latestSeenByMessageId([
        message("in-3", "incoming"),
        message("out-2", "outgoing", [reader("Ina")]),
        message("in-1", "incoming"),
      ]),
    ).toBe("out-2");
  });

  it("never shows receipts in a direct chat", () => {
    expect(
      latestSeenByMessageId([message("out-1", "outgoing", [reader("Ina")])], {
        direct: true,
      }),
    ).toBeNull();
  });

  it("never treats a delivered message's readers as seen-by", () => {
    expect(
      latestSeenByMessageId([
        message("out-1", "outgoing", [reader("Ina")], "delivered"),
      ]),
    ).toBeNull();
  });

  it("skips a delivered bubble with stale readers and picks the last read one", () => {
    expect(
      latestSeenByMessageId([
        message("out-3", "outgoing", [reader("Adam")], "delivered"),
        message("out-2", "outgoing", [reader("Ina")], "read"),
        message("out-1", "outgoing", [reader("Ina")], "read"),
      ]),
    ).toBe("out-2");
  });
});
