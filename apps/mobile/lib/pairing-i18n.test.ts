import { beforeAll, describe, expect, it } from "vitest";

import {
  dictionaries,
  loadAllDictionaries,
  SUPPORTED_LOCALES,
} from "./i18n/locales";

const PAIRING_KEYS = [
  "connect.waitingForApproval",
  "connect.pairingStoppedTitle",
  "connect.pairingStoppedBody",
  "connect.stopPairing",
  "connect.requestingCode",
  "connect.linkedDevice",
  "connect.refreshQr",
  "connect.qrAccessibility",
  "pairing.fail.timeoutTitle",
  "pairing.fail.timeoutBody",
  "pairing.fail.alreadyLinkedTitle",
  "pairing.fail.alreadyLinkedBody",
  "pairing.fail.unsupportedTitle",
  "pairing.fail.unsupportedBody",
  "pairing.fail.refreshTitle",
  "pairing.fail.refreshBody",
  "accounts.scanQrLabel",
  "accounts.qrRefreshFailed",
] as const;

beforeAll(async () => {
  await loadAllDictionaries();
});

describe("WhatsApp pairing i18n parity", () => {
  it("ships every pairing key in all 19 locales", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = dictionaries[locale] ?? {};
      for (const key of PAIRING_KEYS) {
        expect(dictionary[key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
      expect(dictionary["connect.linkedDevice"], locale).toContain("{device}");
    }
  });

  it("has Czech translations for the new pairing copy", () => {
    const en = dictionaries.en ?? {};
    const cs = dictionaries.cs ?? {};
    for (const key of PAIRING_KEYS) {
      expect(cs[key], key).toBeTruthy();
      expect(cs[key], `${key} should be translated`).not.toBe(en[key]);
    }
    expect(cs["connect.linkedDevice"]).toContain("{device}");
  });

  it("keeps localized failure copy free of raw keys or placeholder leaks", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = dictionaries[locale] ?? {};
      for (const key of PAIRING_KEYS) {
        const copy = dictionary[key] ?? "";
        expect(copy, `${locale} ${key}`).not.toMatch(/\bundefined\b|\[object/);
        if (key !== "connect.linkedDevice") {
          expect(copy, `${locale} ${key}`).not.toContain("{device}");
        }
      }
    }
  });
});
