//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it, vi } from "vitest";

/** `appearance.ts` reads the native file system at import; keep it inert. */
vi.mock("expo-file-system", () => ({
  Paths: { document: "/documents" },
  File: class {
    constructor(_directory: string, _name: string) {}
    get exists() {
      return false;
    }
    textSync() {
      throw new Error("missing");
    }
    writeSync() {}
  },
}));
vi.mock("expo-updates", () => ({ reloadAsync: () => Promise.resolve() }));

import { appearanceById, type BubbleTokens } from "./appearance";
import {
  MODE_VARIANTS,
  VARIANT_DEFAULTS,
  VARIANT_KEYS,
  variantFor,
  type Variant,
} from "./variant";
import {
  bubbleFrame,
  MEASURED_READ_TICK,
  modeChromeOverrides,
  rowFrame,
  showsSourceBadge,
  showsSourceTag,
  tickInk,
} from "./variant-style";

/** The bubble geometry a mode declares, as the resolver receives it. */
function geometry(
  id: "ppipac" | "beeper" | "instagram" | "whatsapp" | "yord",
) {
  const { bubble } = appearanceById(id);
  return bubble;
}

/** `VARIANT_DEFAULTS` must name every key once; a rename then fails here. */
const COVERAGE: Record<keyof Variant, true> = {
  "bubble.radius": true,
  "bubble.maxWidthPct": true,
  "bubble.padding": true,
  "bubble.tail": true,
  "bubble.lineHeight": true,
  "meta.inline": true,
  "meta.gutter": true,
  "meta.tickColor": true,
  "meta.everyBubble": true,
  "separator.style": true,
  "chat.wallpaper": true,
  "row.height": true,
  "row.avatar": true,
  "row.inset": true,
  "row.unread": true,
  "row.unreadPlacement": true,
  "row.divider": true,
  "row.nameSize": true,
  "row.previewSize": true,
  "row.timeSize": true,
  "row.unreadTime": true,
  "row.senderPrefix": true,
  "row.entrance": true,
  "header.kind": true,
  "chip.height": true,
  "chip.gap": true,
  "composer.shape": true,
  "composer.pillHeight": true,
  "composer.actionSize": true,
  "composer.lineHeight": true,
};

describe("variant coverage", () => {
  it("declares every key exactly once", () => {
    expect(Object.keys(COVERAGE).sort()).toEqual([...VARIANT_KEYS].sort());
  });

  it("declares a variant for every mode, ppipac included", () => {
    expect(Object.keys(MODE_VARIANTS).sort()).toEqual([
      "beeper",
      "instagram",
      "ppipac",
      "whatsapp",
      "yord",
    ]);
  });
});

describe("ppipac defaults are its own shape", () => {
  it("resolves ppipac to the defaults with its own bubble token padding", () => {
    const defaults = {
      ...VARIANT_DEFAULTS,
      "bubble.padding": { x: 11, top: 8, bottom: 10 },
    };
    expect(variantFor("ppipac", geometry("ppipac"))).toEqual(defaults);
  });

  it("keeps the inbox row on its 72 pt pitch", () => {
    const frame = rowFrame(variantFor("ppipac", geometry("ppipac")));
    expect(frame).toMatchObject({
      minHeight: 72,
      paddingVertical: 12,
      inset: 16,
      avatar: 48,
      badge: 21,
      nameSize: 16,
      previewSize: 13.5,
      timeSize: 11,
    });
    // 18 pt snippet box, 21 pt name box, 15.4 pt time box: the ratios the
    // style table used to hardcode.
    expect(frame.nameLineHeight).toBeCloseTo(21, 5);
    expect(frame.previewLineHeight).toBeCloseTo(18, 5);
    expect(frame.timeLineHeight).toBeCloseTo(15.4, 5);
  });

  it("keeps the compact default bubble box", () => {
    const frame = bubbleFrame(geometry("ppipac"), variantFor("ppipac", geometry("ppipac")));
    expect(frame).toEqual({
      paddingHorizontal: 11,
      paddingTop: 8,
      paddingBottom: 10,
      borderRadius: 16,
      maxWidthPercent: 79,
      lineHeight: 20,
    });
  });

  it("compacts the default YORD bubble toward WhatsApp", () => {
    const frame = bubbleFrame(geometry("yord"), variantFor("yord", geometry("yord")));
    expect(frame).toEqual({
      paddingHorizontal: 9,
      paddingTop: 6,
      paddingBottom: 8,
      borderRadius: 16,
      maxWidthPercent: 79,
      lineHeight: 20,
    });
  });

  it("falls back to the defaults for an unknown mode", () => {
    expect(variantFor("nope", geometry("ppipac"))).toEqual({
      ...VARIANT_DEFAULTS,
      "bubble.padding": { x: 11, top: 8, bottom: 10 },
    });
  });
});

describe("whatsapp changes shape, not just paint", () => {
  const tokens = geometry("whatsapp");
  const variant = variantFor("whatsapp", tokens);

  it("takes the bubble box from its own tokens", () => {
    expect(bubbleFrame(tokens, variant)).toEqual({
      paddingHorizontal: 10,
      paddingTop: 6,
      paddingBottom: 6,
      borderRadius: 10,
      maxWidthPercent: 79,
      lineHeight: 20,
    });
    expect(variant["bubble.tail"]).toBe("none");
  });

  it("gives the inbox a 77 pt row with a 49 pt avatar", () => {
    expect(rowFrame(variant)).toMatchObject({
      minHeight: 77,
      paddingVertical: 14,
      inset: 14,
      avatar: 49,
      badge: 20,
      nameSize: 17,
      previewSize: 14,
      timeSize: 12,
    });
    expect(variant["row.unreadPlacement"]).toBe("under-time");
  });

  it("swaps the search field for a title header and shrinks the chips", () => {
    expect(variant["header.kind"]).toBe("title");
    expect(variant["row.inset"]).toBe(14);
    expect(variant["chip.height"]).toBe(32);
    expect(variant["chip.gap"]).toBe(10);
    expect(variant["row.divider"]).toBe(false);
  });

  it("raises the composer to 48 dp and tightens its line box", () => {
    expect(variant["composer.pillHeight"]).toBe(48);
    expect(variant["composer.actionSize"]).toBe(48);
    expect(variant["composer.lineHeight"]).toBe(20);
  });

  it("uses the measured receipt blue and an 11 pt gutter", () => {
    expect(variant["meta.tickColor"]).toBe("read");
    expect(tickInk(variant, "#21C063")).toBe(MEASURED_READ_TICK);
    expect(MEASURED_READ_TICK).toBe("#53BDEB");
    expect(variant["meta.gutter"]).toBeGreaterThan(VARIANT_DEFAULTS["meta.gutter"]);
  });

  it("marks unread rows and group senders", () => {
    expect(variant["row.unreadTime"]).toBe(true);
    expect(variant["row.senderPrefix"]).toBe(true);
  });

  it("stamps every bubble and chips its day separator", () => {
    expect(variant["meta.everyBubble"]).toBe(true);
    expect(variant["separator.style"]).toBe("chip");
  });

  it("leaves Beeper on the defaults and gives Instagram its 72/56 density", () => {
    expect(variantFor("beeper", geometry("beeper"))).toEqual({
      ...VARIANT_DEFAULTS,
      // Its 18 pt corner always came from the bubble token; the token padding
      // (11/8/10) still wins over the compact defaults.
      "bubble.radius": 18,
      "bubble.padding": { x: 11, top: 8, bottom: 10 },
    });
    const instagram = variantFor("instagram", geometry("instagram"));
    expect(instagram).toMatchObject({
      "bubble.radius": 18,
      "separator.style": "text",
      "row.height": 72,
      "row.avatar": 56,
      "row.unread": 8,
      "row.unreadPlacement": "dot",
    });
  });

  it("selects one separator shape per mode", () => {
    expect(variantFor("ppipac", geometry("ppipac"))["separator.style"]).toBe("rules");
    expect(variantFor("beeper", geometry("beeper"))["separator.style"]).toBe("rules");
    expect(variantFor("whatsapp", geometry("whatsapp"))["separator.style"]).toBe("chip");
    expect(variantFor("instagram", geometry("instagram"))["separator.style"]).toBe("text");
  });
});

describe("unread placement per variant", () => {
  it("defaults to the preview line and moves per mode", () => {
    expect(variantFor("ppipac", geometry("ppipac"))["row.unreadPlacement"]).toBe("preview");
    expect(variantFor("beeper", geometry("beeper"))["row.unreadPlacement"]).toBe("preview");
    expect(variantFor("whatsapp", geometry("whatsapp"))["row.unreadPlacement"]).toBe("under-time");
    expect(variantFor("instagram", geometry("instagram"))["row.unreadPlacement"]).toBe("dot");
  });

  it("keeps the badge a count pill except for Instagram's bare dot", () => {
    expect(variantFor("ppipac", geometry("ppipac"))["row.unread"]).toBe(21);
    expect(variantFor("whatsapp", geometry("whatsapp"))["row.unread"]).toBe(20);
    expect(variantFor("instagram", geometry("instagram"))["row.unread"]).toBe(8);
  });
});

describe("settings rows token", () => {
  it("is gone instead of declared and unread", () => {
    expect("settings.rows" in VARIANT_DEFAULTS).toBe(false);
    expect("settings.rows" in MODE_VARIANTS.whatsapp).toBe(false);
  });
});

describe("resolver contract", () => {
  const stacked: BubbleTokens = { ...geometry("ppipac"), timestamp: "stacked" };

  it("derives inline metadata from the bubble token", () => {
    expect(variantFor("ppipac", geometry("ppipac"))["meta.inline"]).toBe(true);
    expect(variantFor("whatsapp", geometry("whatsapp"))["meta.inline"]).toBe(true);
    expect(variantFor("ppipac", stacked)["meta.inline"]).toBe(false);
  });

  it("lets the token geometry win over a stale mode value", () => {
    const variant = variantFor("whatsapp", { ...geometry("whatsapp"), bubbleRadius: 12 });
    expect(variant["bubble.radius"]).toBe(12);
  });

  it("keeps the accent tick for the modes that declare it", () => {
    expect(tickInk(variantFor("ppipac", geometry("ppipac")), "#D9A441")).toBe("#D9A441");
  });
});

describe("whatsapp chrome, wallpaper and badges", () => {
  it("draws the doodle wallpaper only in whatsapp mode", () => {
    expect(variantFor("whatsapp", geometry("whatsapp"))["chat.wallpaper"]).toBe(true);
    for (const id of ["ppipac", "beeper", "instagram"] as const) {
      expect(variantFor(id, geometry(id))["chat.wallpaper"]).toBe(false);
    }
  });

  it("turns the inbox entrance off only in whatsapp mode", () => {
    expect(variantFor("whatsapp", geometry("whatsapp"))["row.entrance"]).toBe(false);
    for (const id of ["ppipac", "beeper", "instagram"] as const) {
      expect(variantFor(id, geometry(id))["row.entrance"]).toBe(true);
    }
  });

  it("paints whatsapp's dark chrome with the brief values", () => {
    expect(modeChromeOverrides("whatsapp", "dark")).toEqual({
      titleInk: "#FFFFFF",
      chipColor: "#1F2C34",
      chipActive: "#005C4B",
      chipActiveInk: "#E9EDEF",
      fabColor: "#25D366",
      fabInk: "#FFFFFF",
      unreadBadge: "#25D366",
      unreadBadgeInk: "#0B141A",
      composerSurface: "#2A3942",
      composerPlaceholder: "#E9EDEF",
      sendColor: "#25D366",
      sendInk: "#FFFFFF",
      headerSurface: "#1F2C34",
      headerInk: "#FFFFFF",
    });
  });

  it("leaves every other mode and the light scheme on their own tokens", () => {
    expect(modeChromeOverrides("whatsapp", "light")).toEqual({});
    expect(modeChromeOverrides("ppipac", "dark")).toEqual({});
    expect(modeChromeOverrides("beeper", "dark")).toEqual({});
    expect(modeChromeOverrides("instagram", "dark")).toEqual({});
  });

  it("gives only whatsapp a composer surface and send circle", () => {
    for (const id of ["ppipac", "beeper", "instagram"] as const) {
      expect(modeChromeOverrides(id, "dark").composerSurface).toBeUndefined();
      expect(modeChromeOverrides(id, "dark").sendColor).toBeUndefined();
    }
    const whatsapp = modeChromeOverrides("whatsapp", "dark");
    expect(whatsapp.composerSurface).toBe("#2A3942");
    expect(whatsapp.sendColor).toBe("#25D366");
    expect(whatsapp.sendInk).toBe("#FFFFFF");
  });

  it("hides only whatsapp's own avatar badge in whatsapp mode", () => {
    expect(showsSourceBadge("whatsapp", "whatsapp", true)).toBe(false);
    expect(showsSourceBadge("whatsapp", "telegram", true)).toBe(true);
    expect(showsSourceBadge("ppipac", "whatsapp", true)).toBe(true);
    expect(showsSourceBadge("instagram", "instagram", true)).toBe(true);
    expect(showsSourceBadge("whatsapp", "whatsapp", false)).toBe(false);
  });

  it("keeps the source tag on a single-source inbox outside whatsapp mode", () => {
    // One source used to hide the whole tag; the default mode still wants it,
    // because the tag is the only network mark a whatsapp-only list has.
    expect(showsSourceTag("ppipac", 1)).toBe(true);
    expect(showsSourceTag("whatsapp", 1)).toBe(false);
    expect(showsSourceTag("ppipac", 2)).toBe(true);
    expect(showsSourceTag("whatsapp", 2)).toBe(true);
  });

  it("shows every source badge outside whatsapp mode", () => {
    // The badge is a brand mark for whatsapp and a monogram for the rest; no
    // source loses its badge just because of the active mode.
    for (const source of [
      "whatsapp",
      "telegram",
      "discord",
      "slack",
      "matrix",
      "instagram",
      "facebook",
      "sms",
      "local",
    ]) {
      expect(showsSourceBadge("ppipac", source, true)).toBe(true);
      expect(showsSourceBadge("whatsapp", source, true)).toBe(source !== "whatsapp");
      expect(showsSourceBadge("ppipac", source, false)).toBe(false);
    }
  });
});
