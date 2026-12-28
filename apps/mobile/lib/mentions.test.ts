import { describe, expect, it } from "vitest";

import {
  buildMentionIndex,
  mentionFallback,
  mentionIndexFromRefs,
  mentionSegments,
  mentionSnippet,
  mentionToken,
  sameMentionIndex,
} from "./mentions";

const names = new Map<string, string>([
  ["125413296730353", "Jakub Sixta"],
  ["420776123456", "Anna"],
]);

describe("mentionSegments", () => {
  it("resolves a raw WhatsApp digit token to the person's name", () => {
    const segments = mentionSegments("hey @125413296730353 thanks", names);
    expect(segments.map((segment) => segment.type)).toEqual([
      "text",
      "mention",
      "text",
    ]);
    expect(segments[1]).toMatchObject({
      text: "@125413296730353",
      display: "@Jakub Sixta",
      resolved: true,
      token: "125413296730353",
    });
  });

  it("keeps a ppipac username mention as written", () => {
    const segments = mentionSegments("@jachym look", undefined);
    expect(segments[0]).toMatchObject({
      type: "mention",
      display: "@jachym",
      resolved: true,
    });
  });

  it("does not touch an e-mail address or a URL path", () => {
    const text = "a@b.com and https://x/@user";
    const segments = mentionSegments(text, names);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ type: "text", display: text });
  });

  it("keeps two mentions in order, including one at the end", () => {
    const segments = mentionSegments(
      "@420776123456 and @125413296730353",
      names,
    );
    expect(segments.map((segment) => segment.type)).toEqual([
      "mention",
      "text",
      "mention",
    ]);
    expect(segments[0]?.display).toBe("@Anna");
    expect(segments[2]?.display).toBe("@Jakub Sixta");
  });

  it("keeps a stored multi-word display name as one mention", () => {
    // `localize` writes `@Jakub Sixta` into the text; the range must cover the
    // whole name, because the renderer paints exactly one accent run per
    // mention segment.
    const segments = mentionSegments("@Jakub Sixta ty des taky", names);
    expect(segments.map((segment) => segment.type)).toEqual(["mention", "text"]);
    expect(segments[0]).toMatchObject({
      text: "@Jakub Sixta",
      display: "@Jakub Sixta",
      resolved: true,
    });
    expect(segments[1]).toMatchObject({ type: "text", display: " ty des taky" });
  });

  it("degrades an unknown long token to something short", () => {
    const segments = mentionSegments("@125413296730353 hi", undefined);
    expect(segments[0]).toMatchObject({
      resolved: false,
      display: "@1254…",
    });
    expect(segments[0]?.display).not.toContain("125413296730353");
  });

  it("leaves short numbers alone: they are not mention tokens", () => {
    const segments = mentionSegments("call @420123", names);
    expect(segments.every((segment) => segment.type === "text")).toBe(true);
  });
});

describe("mentionFallback", () => {
  it("shows a phone number when the digits look like one", () => {
    expect(mentionFallback("420777627319")).toBe("+420777627319");
  });

  it("shortens a LID instead of printing all fifteen digits", () => {
    expect(mentionFallback("125413296730353")).toBe("@1254…");
  });
});

describe("buildMentionIndex", () => {
  it("aliases a LID to the name its phone twin carries", () => {
    const index = buildMentionIndex([
      { id: "420777627319@s.whatsapp.net", name: "Jakub Sixta" },
      { id: "133616499732656@lid", phone: "+420777627319" },
    ]);
    expect(index.get("133616499732656")).toBe("Jakub Sixta");
    expect(index.get("420777627319")).toBe("Jakub Sixta");
  });

  it("ignores masked contact names and unnamed rows", () => {
    const index = buildMentionIndex([
      { id: "420777604766@s.whatsapp.net", name: "+420∙∙∙∙∙∙∙66" },
      { id: "999@s.whatsapp.net", name: "  " },
    ]);
    expect(index.size).toBe(0);
  });

  it("takes names from message senders when the participant row has none", () => {
    const index = buildMentionIndex([
      { id: "125413296730353@lid" },
      { id: "125413296730353@lid", name: "Jakub Sixta" },
    ]);
    expect(index.get("125413296730353")).toBe("Jakub Sixta");
  });

  it("prefers a valid contact-map name over a push/masked name and rejects placeholders", () => {
    const index = buildMentionIndex([
      { id: "133616499732656@lid", phone: "+420777627319", name: "Jakub Sixta" },
      { id: "420777627319@s.whatsapp.net", name: "Blbýsek 💀" },
      { id: "420777604766@s.whatsapp.net", name: "+420∙∙∙∙∙∙∙66" },
      { id: "125413296730353@lid", name: "Unknown member" },
    ]);
    expect(index.get("133616499732656")).toBe("Jakub Sixta");
    expect(index.get("420777627319")).toBe("Jakub Sixta");
    expect(index.has("420777604766")).toBe(false);
    expect(index.has("125413296730353")).toBe(false);
    expect(
      mentionIndexFromRefs([{ token: "420777627319", name: "+420∙∙∙∙∙∙∙66" }]),
    ).toEqual(new Map());
    expect(
      mentionSegments("@420777627319", {
        "420777627319": "+420∙∙∙∙∙∙∙66",
      })[0],
    ).toMatchObject({ display: "+420777627319", resolved: false });
  });

  it("compares indexes by content so a re-sync keeps the same Map identity", () => {
    const a = buildMentionIndex([{ id: "1@lid", name: "Anna" }]);
    const b = buildMentionIndex([{ id: "1@lid", name: "Anna" }]);
    expect(sameMentionIndex(a, a)).toBe(true);
    expect(sameMentionIndex(a, b)).toBe(true);
    expect(
      sameMentionIndex(a, buildMentionIndex([{ id: "1@lid", name: "Bob" }])),
    ).toBe(false);
    expect(
      sameMentionIndex(a, buildMentionIndex([{ id: "2@lid", name: "Anna" }])),
    ).toBe(false);
    expect(sameMentionIndex(null, b)).toBe(false);
  });
});

describe("mentionSnippet", () => {
  it("resolves the names the server persisted with the message", () => {
    const index = mentionIndexFromRefs([
      { token: "125413296730353", name: "Jakub Sixta" },
    ]);
    expect(mentionSnippet("@125413296730353 ty des taky", index)).toBe(
      "@Jakub Sixta ty des taky",
    );
    expect(mentionToken("125413296730353@lid")).toBe("125413296730353");
  });

  it("collapses newlines for a one-line quote", () => {
    expect(mentionSnippet("first\nsecond", undefined)).toBe("first second");
  });

  it("keeps a multi-word name whole in a reply quote", () => {
    const index = mentionIndexFromRefs([
      { token: "125413296730353", name: "Jakub Sixta" },
    ]);
    // A quote is serialised back to one string: the whole resolved name has to
    // survive as one run, not `@Jakub` + a plain ` Sixta`.
    expect(mentionSnippet("@Jakub Sixta ty des taky", index)).toBe(
      "@Jakub Sixta ty des taky",
    );
    expect(mentionSnippet("@125413296730353 ty des taky", index)).toBe(
      "@Jakub Sixta ty des taky",
    );
  });

  it("does not break a name when the quote is collapsed to one line", () => {
    const index = mentionIndexFromRefs([
      { token: "125413296730353", name: "Jakub Sixta" },
    ]);
    expect(mentionSnippet("first line\n@Jakub Sixta", index)).toBe(
      "first line @Jakub Sixta",
    );
  });
});
