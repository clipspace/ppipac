import { describe, expect, it } from "vitest";

import { foldSearchText } from "./search-fold";

describe("foldSearchText", () => {
  it("folds case and Czech/Slavic diacritics", () => {
    expect(foldSearchText("Jáchym Šolta")).toBe("jachym solta");
    expect(foldSearchText("Marie Nováková")).toBe("marie novakova");
    expect(foldSearchText("Český Krumlov")).toBe("cesky krumlov");
    expect(foldSearchText("Řeřicha, Žluťoučký kůň")).toBe(
      "rericha, zlutoucky kun",
    );
    expect(foldSearchText("Łódź")).toBe("lodz");
    expect(foldSearchText("Đorđe")).toBe("dorde");
  });

  it("folds letters without a canonical NFD decomposition and handles empty input", () => {
    expect(foldSearchText("Straße")).toBe("strasse");
    expect(foldSearchText("Ægir Øyvind")).toBe("aegir oyvind");
    expect(foldSearchText("Œuvre")).toBe("oeuvre");
    expect(foldSearchText("")).toBe("");
  });
});
