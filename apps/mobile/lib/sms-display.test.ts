import { describe, expect, it } from "vitest";

import {
  displayChatTitle,
  smsContactName,
  smsDigits,
} from "./sms-display";

const CONTACTS = [
  { name: "Anna", phoneDigits: "777123456" },
  { name: "Work", phoneDigits: "420792311999" },
];

describe("SMS display names", () => {
  it("normalizes phones to digits", () => {
    expect(smsDigits("+420 792 311 999")).toBe("420792311999");
    expect(smsDigits(null)).toBe("");
  });

  it("overlays the device contact for an SMS chat", () => {
    expect(
      smsContactName(
        { source: "sms", title: "+420 792 311 999", remote_id: "+420792311999" },
        CONTACTS,
      ),
    ).toBe("Work");
    expect(
      displayChatTitle(
        { source: "sms", title: "+420 792 311 999", remote_id: "+420792311999" },
        CONTACTS,
      ),
    ).toBe("Work");
  });

  it("matches a saved local number by its suffix", () => {
    expect(
      smsContactName(
        { source: "sms", title: "+420 777 123 456", remote_id: "+420777123456" },
        CONTACTS,
      ),
    ).toBe("Anna");
  });

  it("falls back to the server title when nothing matches", () => {
    expect(
      displayChatTitle(
        { source: "sms", title: "+420 111 222 333", remote_id: "+420111222333" },
        CONTACTS,
      ),
    ).toBe("+420 111 222 333");
  });

  it("never rewrites another source", () => {
    const chat = { source: "whatsapp" as const, title: "Anna" };
    expect(smsContactName(chat, CONTACTS)).toBeNull();
    expect(displayChatTitle(chat, CONTACTS)).toBe("Anna");
  });

  it("ignores numbers too short to be a real match", () => {
    expect(
      smsContactName(
        { source: "sms", title: "123", remote_id: "123" },
        [{ name: "Short", phoneDigits: "123" }],
      ),
    ).toBeNull();
  });

  it("has no title for no chat", () => {
    expect(displayChatTitle(null, CONTACTS)).toBeNull();
  });
});
