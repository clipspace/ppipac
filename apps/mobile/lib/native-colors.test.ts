import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { YORD_DARK, YORD_LIGHT } from "./yord";

/**
 * The native window, splash and adaptive icon paint before JS boots, so they
 * cannot read the appearance store. Keep them on YORD's canvas tokens instead
 * of the old ppipac graphite neutral ground.
 */
const mobileRoot = decodeURIComponent(new URL("../", import.meta.url).pathname);

interface SplashConfig {
  backgroundColor: string;
  dark?: { backgroundColor?: string };
}

const app = JSON.parse(readFileSync(`${mobileRoot}app.json`, "utf8")) as {
  expo: {
    backgroundColor: string;
    android: { adaptiveIcon: { backgroundColor: string } };
    plugins: unknown[];
  };
};

function splashConfig(): SplashConfig | undefined {
  for (const plugin of app.expo.plugins) {
    if (
      Array.isArray(plugin) &&
      plugin[0] === "expo-splash-screen" &&
      plugin[1] &&
      typeof plugin[1] === "object"
    ) {
      return plugin[1] as SplashConfig;
    }
  }
  return undefined;
}

describe("native YORD colors", () => {
  it("uses YORD canvases for the root window, adaptive icon and splash", () => {
    const splash = splashConfig();
    expect(splash).toBeDefined();
    expect(app.expo.backgroundColor).toBe(YORD_DARK.canvas);
    expect(app.expo.android.adaptiveIcon.backgroundColor).toBe(YORD_DARK.canvas);
    expect(splash?.backgroundColor).toBe(YORD_LIGHT.canvas);
    expect(splash?.dark?.backgroundColor).toBe(YORD_DARK.canvas);
  });

  it("does not keep the old ppipac native palette", () => {
    const config = JSON.stringify(app.expo);
    expect(config).not.toMatch(/#141312/i);
    expect(config).not.toMatch(/#f1f1f1/i);
  });

  it("keeps the Android icon sync script on the same YORD canvases", () => {
    const script = readFileSync(
      `${mobileRoot}scripts/sync-android-icons.mjs`,
      "utf8",
    );
    expect(script).toContain(`const YORD_DARK_CANVAS = "${YORD_DARK.canvas}";`);
    expect(script).toContain(
      `const YORD_LIGHT_CANVAS = "${YORD_LIGHT.canvas}";`,
    );
    expect(script).not.toMatch(/#141312|#f1f1f1/i);
  });
});
