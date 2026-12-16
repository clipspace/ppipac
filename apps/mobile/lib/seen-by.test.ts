import { describe, expect, it } from "vitest";

import { readerLabel, seenBySummary, UNKNOWN_READER } from "./seen-by";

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
