import { describe, expect, it } from "vitest";

import { isExperimentalSource, sourceBrandName, sourceMonogram } from "./source-brand";

describe("source brand icons", () => {
  it("gives Instagram its real brand mark instead of the IG monogram", () => {
    expect(sourceBrandName("instagram")).toBe("instagram");
    expect(sourceMonogram("instagram")).toBe("IG");
  });

  it("maps every network source to a real mark", () => {
    for (const source of [
      "whatsapp",
      "telegram",
      "discord",
      "slack",
      "matrix",
      "instagram",
      "facebook",
      "snapchat",
    ] as const) {
      expect(sourceBrandName(source)).toBe(source);
    }
    expect(sourceMonogram("snapchat")).toBe("SC");
  });

  it("marks every network except WhatsApp and Instagram as experimental", () => {
    for (const source of ["whatsapp", "instagram", "local"] as const) {
      expect(isExperimentalSource(source)).toBe(false);
    }
    for (const source of [
      "telegram",
      "discord",
      "slack",
      "matrix",
      "facebook",
      "snapchat",
      "sms",
    ] as const) {
      expect(isExperimentalSource(source)).toBe(true);
    }
  });

  it("keeps local rooms as the ppipac monogram", () => {
    expect(sourceBrandName("local")).toBeNull();
    expect(sourceMonogram("local")).toBe("PP");
  });

  it("gives SMS a monogram without inventing a brand mark", () => {
    expect(sourceBrandName("sms")).toBeNull();
    expect(sourceMonogram("sms")).toBe("SMS");
  });
});
