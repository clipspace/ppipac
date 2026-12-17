import { describe, expect, it } from "vitest";

import { pollComposerPresentation } from "./poll-composer";

describe("poll composer presentation", () => {
  it("shows the audience choice on WhatsApp and defaults to public", () => {
    const view = pollComposerPresentation(true, "whatsapp");
    expect(view.native).toBe(true);
    expect(view.subtitle).toBe("Native poll on WhatsApp");
    expect(view.subtitle).not.toContain("Local");
    expect(view.showAudienceOptions).toBe(true);
    expect(view.defaultAnonymous).toBe(false);
    // WhatsApp polls still have no expiry field on the wire.
    expect(view.showExpiryOptions).toBe(false);
  });

  it("keeps anonymous and expiry for a local poll", () => {
    const view = pollComposerPresentation(false, "whatsapp");
    expect(view.subtitle).toBe("Local ppipac poll on WhatsApp");
    expect(view.showAudienceOptions).toBe(true);
    expect(view.showExpiryOptions).toBe(true);
    expect(view.defaultAnonymous).toBe(false);
  });

  it("keeps the audience controls where the network supports them", () => {
    const view = pollComposerPresentation(true, "telegram");
    expect(view.showAudienceOptions).toBe(true);
    expect(view.showExpiryOptions).toBe(true);
    expect(view.defaultAnonymous).toBe(false);
    expect(view.subtitle).toBe("Native poll on Telegram");
  });
});
