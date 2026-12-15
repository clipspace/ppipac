import { describe, expect, it } from "vitest";

import { contactEvent } from "../src/whatsapp/extras.js";

describe("contact events", () => {
  it("maps a LID contact through the phone number WhatsApp supplied", () => {
    const event = contactEvent({
      id: "28183659290703@lid",
      phoneNumber: "+420735232768",
      name: "Daniel",
    });
    expect(event).toEqual({
      remote_id: "420735232768@s.whatsapp.net",
      lid_remote_id: "28183659290703@lid",
      name: "Daniel",
      phone_number: "+420735232768",
    });
  });

  it("never invents a phone number from LID digits", () => {
    const event = contactEvent({ id: "28183659290703@lid", name: "Daniel" });
    expect(event).toEqual({
      remote_id: "28183659290703@lid",
      name: "Daniel",
    });
    expect(event).not.toHaveProperty("phone_number");
  });

  it("prefers an explicit mapping answer over the raw LID", () => {
    const event = contactEvent(
      { id: "28183659290703@lid" },
      "420735232768:3@s.whatsapp.net",
    );
    expect(event?.remote_id).toBe("420735232768@s.whatsapp.net");
    expect(event?.lid_remote_id).toBe("28183659290703@lid");
    expect(event).not.toHaveProperty("phone_number");
  });

  it("keeps the phone fallback for a real PN contact", () => {
    const event = contactEvent({ id: "420735232768@s.whatsapp.net" });
    expect(event?.remote_id).toBe("420735232768@s.whatsapp.net");
    expect(event?.phone_number).toBe("+420735232768");
    expect(event).not.toHaveProperty("lid_remote_id");
  });

  it("carries the LID twin of a PN contact so the server can alias it", () => {
    const event = contactEvent({
      id: "420735232768:3@s.whatsapp.net",
      lid: "28183659290703@lid",
    });
    expect(event?.remote_id).toBe("420735232768@s.whatsapp.net");
    expect(event?.lid_remote_id).toBe("28183659290703@lid");
  });
});
