import { describe, expect, it } from "vitest";

import { canFetchSenderAvatar, sourceHasProfilePhotos } from "./avatars";

describe("avatar source rules", () => {
  it("allows profile photos for WhatsApp and Instagram", () => {
    expect(sourceHasProfilePhotos("whatsapp")).toBe(true);
    expect(sourceHasProfilePhotos("instagram")).toBe(true);
    expect(sourceHasProfilePhotos("telegram")).toBe(false);
    expect(sourceHasProfilePhotos("local")).toBe(false);
    expect(sourceHasProfilePhotos("sms")).toBe(false);
    expect(sourceHasProfilePhotos(null)).toBe(false);
  });

  it("accepts WhatsApp JIDs and Instagram numeric sender ids", () => {
    expect(canFetchSenderAvatar("15550001111@s.whatsapp.net")).toBe(true);
    expect(canFetchSenderAvatar("88076978274335@lid")).toBe(true);
    expect(canFetchSenderAvatar("42")).toBe(true);
    expect(canFetchSenderAvatar(" 42 ")).toBe(true);
    expect(canFetchSenderAvatar("b7a3c8a0-6f4a-4d09-9b18-3e6f0a1d2c3b")).toBe(
      false,
    );
    expect(canFetchSenderAvatar("alice")).toBe(false);
    expect(canFetchSenderAvatar("42", false)).toBe(false);
  });
});
