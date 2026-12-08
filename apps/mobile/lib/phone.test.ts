//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it, vi } from "vitest";

import {
  COUNTRIES,
  countryForRegion,
  dialCodeForRegion,
  flagEmoji,
  deviceRegion,
  nationalDigits,
  preferredRegion,
  regionFromLocale,
  regionFromTimeZone,
  rememberRegion,
  toInternationalDigits,
} from "./phone";

describe("regionFromLocale", () => {
  it("reads the region out of a locale", () => {
    expect(regionFromLocale("cs-CZ")).toBe("CZ");
    expect(regionFromLocale("en_US")).toBe("US");
    expect(regionFromLocale("sr-Latn-RS")).toBe("RS");
    expect(regionFromLocale("de-AT")).toBe("AT");
  });

  it("falls back to the instance's home region", () => {
    expect(regionFromLocale(undefined)).toBe("CZ");
    expect(regionFromLocale("cs")).toBe("CZ");
  });
});

describe("regionFromTimeZone", () => {
  it("maps the zones a phone reports to their country", () => {
    expect(regionFromTimeZone("Europe/Prague")).toBe("CZ");
    expect(regionFromTimeZone("Europe/Bratislava")).toBe("SK");
    expect(regionFromTimeZone("Europe/Berlin")).toBe("DE");
    expect(regionFromTimeZone("Europe/Kyiv")).toBe("UA");
  });

  it("accepts different capitalisation and rejects unknown zones", () => {
    expect(regionFromTimeZone("europe/prague")).toBe("CZ");
    expect(regionFromTimeZone("UTC")).toBeNull();
    expect(regionFromTimeZone(undefined)).toBeNull();
  });
});

describe("deviceRegion", () => {
  it("prefers the time zone over an English locale", () => {
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({
        locale: "en-US",
        timeZone: "Europe/Prague",
      } as Intl.ResolvedDateTimeFormatOptions);
    expect(deviceRegion()).toBe("CZ");
    spy.mockRestore();
  });

  it("falls back to the locale when the zone is not in the table", () => {
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({
        locale: "en-US",
        timeZone: "UTC",
      } as Intl.ResolvedDateTimeFormatOptions);
    expect(deviceRegion()).toBe("US");
    spy.mockRestore();
  });
});

describe("dialCodeForRegion", () => {
  it("maps known regions and defaults to +420", () => {
    expect(dialCodeForRegion("CZ")).toBe("420");
    expect(dialCodeForRegion("sk")).toBe("421");
    expect(dialCodeForRegion("ZZ")).toBe("420");
  });
});

describe("toInternationalDigits", () => {
  it("adds the country code to a number typed without one", () => {
    expect(toInternationalDigits("777123456", "CZ")).toBe("420777123456");
    expect(toInternationalDigits("777 123 456", "CZ")).toBe("420777123456");
    expect(toInternationalDigits("601 123 456", "SK")).toBe("421601123456");
    expect(toInternationalDigits("7911123456", "GB")).toBe("447911123456");
  });

  it("trusts an explicit country code", () => {
    expect(toInternationalDigits("+420 777 123 456", "CZ")).toBe(
      "420777123456",
    );
    expect(toInternationalDigits("00420777123456", "CZ")).toBe("420777123456");
    expect(toInternationalDigits("420777123456", "CZ")).toBe("420777123456");
    expect(toInternationalDigits("420777123456", "DE")).toBe("420777123456");
  });

  it("drops a national trunk zero", () => {
    expect(toInternationalDigits("020 7946 0958", "GB")).toBe("442079460958");
  });

  it("adds the US prefix to a ten-digit number", () => {
    expect(toInternationalDigits("4155551234", "US")).toBe("14155551234");
    expect(toInternationalDigits("14155551234", "US")).toBe("14155551234");
  });

  it("keeps short and empty input usable", () => {
    expect(toInternationalDigits("", "CZ")).toBe("");
    expect(toInternationalDigits("777", "CZ")).toBe("420777");
  });
});

describe("country list", () => {
  it("has unique regions and dial codes that match the resolver", () => {
    const regions = new Set(COUNTRIES.map((country) => country.region));
    expect(regions.size).toBe(COUNTRIES.length);
    for (const country of COUNTRIES) {
      expect(dialCodeForRegion(country.region)).toBe(country.dial);
    }
  });

  it("finds a country by region and falls back to Czechia", () => {
    expect(countryForRegion("sk").name).toBe("Slovakia");
    expect(countryForRegion("ZZ").region).toBe("CZ");
    expect(countryForRegion("US").dial).toBe("1");
  });

  it("renders a flag for a region", () => {
    expect(flagEmoji("CZ")).toBe("\u{1F1E8}\u{1F1FF}");
    expect(flagEmoji("CZE")).toBe("");
  });
});

describe("remembered region", () => {
  it("keeps the picker choice for the running app", () => {
    const before = preferredRegion();
    rememberRegion("de");
    expect(preferredRegion()).toBe("DE");
    rememberRegion(before);
    expect(preferredRegion()).toBe(before);
  });
});

describe("nationalDigits", () => {
  it("strips the dial code when the number carries it", () => {
    expect(nationalDigits("420792266256", "CZ")).toBe("792266256");
    expect(nationalDigits("792266256", "CZ")).toBe("792266256");
    expect(nationalDigits("14155551234", "US")).toBe("4155551234");
  });
});
