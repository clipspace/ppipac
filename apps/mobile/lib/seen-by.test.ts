import type { DeliveryStatus } from "@ppipac/contracts";
import { describe, expect, it } from "vitest";

import {
  canShowSeenBy,
  isSelfReader,
  latestSeenByMessageId,
  normalizeReaders,
  readerLabel,
  seenBySummary,
  UNKNOWN_READER,
} from "./seen-by";

function reader(
  name: string | null,
  remote_id?: string,
  read_at?: string,
) {
  const id = remote_id ?? `${encodeURIComponent(name ?? "someone")}@s.whatsapp.net`;
  return read_at === undefined
    ? { name, remote_id: id }
    : { name, remote_id: id, read_at };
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

  it("dedupes readers and orders them by read time", () => {
    expect(
      seenBySummary([
        reader("Adam", "222@s.whatsapp.net", "2026-12-11T16:36:00.000Z"),
        reader("Ina", "111@s.whatsapp.net", "2026-12-11T16:35:30.000Z"),
        reader(null, "222@s.whatsapp.net", "2026-12-11T16:37:00.000Z"),
      ]),
    ).toBe("Seen by Ina and Adam");
    // A duplicate with a newer stamp keeps the name when the newer row has none.
    expect(
      normalizeReaders([
        reader("Adam", "222@s.whatsapp.net", "2026-12-11T16:36:00.000Z"),
        reader(null, "222@s.whatsapp.net", "2026-12-11T16:37:00.000Z"),
      ]).map((row) => row.name),
    ).toEqual(["Adam"]);
  });

  it("never lists the signed-in account itself", () => {
    expect(
      seenBySummary(
        [
          reader("Me", "420777123456@s.whatsapp.net"),
          reader("Ina", "111@s.whatsapp.net"),
        ],
        { selfIds: ["420777123456"] },
      ),
    ).toBe("Seen by Ina");
    expect(
      seenBySummary([reader("Me", "420777123456@s.whatsapp.net")], {
        selfIds: ["420777123456@s.whatsapp.net"],
      }),
    ).toBeNull();
    expect(
      isSelfReader(
        { remote_id: "28183659290703@lid" },
        ["28183659290703@lid"],
      ),
    ).toBe(true);
    expect(
      isSelfReader({ remote_id: "111@s.whatsapp.net" }, [
        "420777123456@s.whatsapp.net",
      ]),
    ).toBe(false);
  });

  it("falls back to participant/contact names and phones", () => {
    expect(
      seenBySummary([reader(null, "28183659290703@lid")], {
        names: new Map([["28183659290703@lid", "Ina"]]),
      }),
    ).toBe("Seen by Ina");
    expect(
      seenBySummary([reader(null, "28183659290703@lid")], {
        phones: new Map([["28183659290703@lid", "+420 777 123 456"]]),
      }),
    ).toBe("Seen by +420 777 123 456");
    // A server name still wins over the lookup.
    expect(
      seenBySummary([reader("Adam", "222@s.whatsapp.net")], {
        names: new Map([["222@s.whatsapp.net", "Other"]]),
      }),
    ).toBe("Seen by Adam");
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
    sender_id?: string,
  ) => ({ id, direction, status, reads: readers, sender_id });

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

  it("picks a delivered group message with partial readers", () => {
    expect(
      latestSeenByMessageId([
        message("out-1", "outgoing", [reader("Ina")], "delivered"),
      ]),
    ).toBe("out-1");
  });

  it("picks a sent message that already carries partial readers", () => {
    expect(
      latestSeenByMessageId([
        message("out-1", "outgoing", [reader("Ina")], "sent"),
      ]),
    ).toBe("out-1");
  });

  it("prefers the newest partial read over an older full read", () => {
    expect(
      latestSeenByMessageId([
        message("out-2", "outgoing", [reader("Adam")], "delivered"),
        message("out-1", "outgoing", [reader("Ina")], "read"),
      ]),
    ).toBe("out-2");
  });

  it("skips failed/pending bubbles with stale readers and picks the last honest one", () => {
    expect(
      latestSeenByMessageId([
        message("out-4", "outgoing", [reader("Adam")], "failed"),
        message("out-3", "outgoing", [reader("Adam")], "pending"),
        message("out-2", "outgoing", [reader("Ina")], "delivered"),
        message("out-1", "outgoing", [reader("Ina")], "read"),
      ]),
    ).toBe("out-2");
  });

  it("skips bubbles whose only reader is our own account", () => {
    expect(
      latestSeenByMessageId(
        [
          message(
            "out-2",
            "outgoing",
            [reader("Me", "111@s.whatsapp.net")],
            "delivered",
            "111@s.whatsapp.net",
          ),
          message("out-1", "outgoing", [reader("Ina", "222@s.whatsapp.net")]),
        ],
        { selfIds: ["111@s.whatsapp.net"] },
      ),
    ).toBe("out-1");
    expect(
      latestSeenByMessageId(
        [
          message(
            "out-1",
            "outgoing",
            [reader("Me", "111@s.whatsapp.net")],
            "delivered",
            "111@s.whatsapp.net",
          ),
        ],
      ),
    ).toBeNull();
  });

  it("matches the visible reader statuses", () => {
    expect(canShowSeenBy("read")).toBe(true);
    expect(canShowSeenBy("delivered")).toBe(true);
    expect(canShowSeenBy("sent")).toBe(true);
    expect(canShowSeenBy("pending")).toBe(false);
    expect(canShowSeenBy("failed")).toBe(false);
  });
});
