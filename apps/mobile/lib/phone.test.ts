//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  dialCodeForRegion,
  regionFromLocale,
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
