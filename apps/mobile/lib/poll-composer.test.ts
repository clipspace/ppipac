import { describe, expect, it } from "vitest";

import { pollComposerPresentation } from "./poll-composer";

describe("poll composer presentation", () => {
  it("trusts the server's native flag for a legacy WhatsApp chat", () => {
    const view = pollComposerPresentation(true, "whatsapp");
    expect(view.native).toBe(true);
    expect(view.subtitle).toBe("Native poll on WhatsApp");
    expect(view.subtitle).not.toContain("Local");
    expect(view.showAudienceOptions).toBe(false);
  });

  it("keeps anonymous and expiry for a local poll", () => {
    const view = pollComposerPresentation(false, "whatsapp");
    expect(view.subtitle).toBe("Local ppipac poll on WhatsApp");
    expect(view.showAudienceOptions).toBe(true);
  });

  it("keeps the audience controls where the network supports them", () => {
    const view = pollComposerPresentation(true, "telegram");
    expect(view.showAudienceOptions).toBe(true);
    expect(view.subtitle).toBe("Native poll on Telegram");
  });
});
