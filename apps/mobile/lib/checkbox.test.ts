import { describe, expect, it } from "vitest";

import { checkboxNext } from "./checkbox";

describe("checkbox behaviour", () => {
  it("toggles on a tap", () => {
    expect(checkboxNext(false)).toBe(true);
    expect(checkboxNext(true)).toBe(false);
  });

  it("ignores a tap while disabled and keeps the value", () => {
    expect(checkboxNext(false, true)).toBeNull();
    expect(checkboxNext(true, true)).toBeNull();
  });
});
