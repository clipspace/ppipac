import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/**
 * Native window, splash and adaptive icon paint before JS boots; they use the
 * M3 baseline light/dark surface tokens per docs/M3-DESIGN.md.
 */
const mobileRoot = decodeURIComponent(new URL("../", import.meta.url).pathname);

interface SplashConfig {
  backgroundColor: string;
  dark?: { backgroundColor?: string };
}

const app = JSON.parse(readFileSync(`${mobileRoot}app.json`, "utf8")) as {
  expo: {
    backgroundColor: string;
    userInterfaceStyle: string;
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

describe("native M3 baseline colors", () => {
  it("uses M3 baseline light/dark surfaces for window, icon and splash", () => {
    const splash = splashConfig();
    expect(splash).toBeDefined();
    expect(app.expo.backgroundColor).toBe("#FEF7FF");
    expect(app.expo.android.adaptiveIcon.backgroundColor).toBe("#141218");
    expect(splash?.backgroundColor).toBe("#FEF7FF");
    expect(splash?.dark?.backgroundColor).toBe("#141218");
  });

  it("follows the OS color scheme automatically", () => {
    expect(app.expo.userInterfaceStyle).toBe("automatic");
  });

  it("does not ship brand fonts or the expo-font plugin", () => {
    const config = JSON.stringify(app.expo);
    expect(config).not.toMatch(/YORD|#f5f4f5|#000000|#ec2555/i);
    expect(app.expo.plugins).not.toContain("expo-font");
    const pkg = JSON.parse(
      readFileSync(`${mobileRoot}package.json`, "utf8"),
    ) as { dependencies: Record<string, string> };
    expect(
      Object.keys(pkg.dependencies).filter((name) =>
        name.startsWith("@expo-google-fonts/"),
      ),
    ).toEqual([]);
  });

  it("keeps the Android icon sync script on M3 surfaces", () => {
    const script = readFileSync(
      `${mobileRoot}scripts/sync-android-icons.mjs`,
      "utf8",
    );
    expect(script).toContain('const M3_LIGHT_SURFACE = "#FEF7FF";');
    expect(script).toContain('const M3_DARK_SURFACE = "#141218";');
    expect(script).not.toMatch(/YORD|c9a227|ec2555/i);
  });

  it("uses M3 primary for notification light colors", () => {
    const push = readFileSync(`${mobileRoot}lib/push.ts`, "utf8");
    expect(push).toContain("lightColor: m3Colors.light.primary");
    expect(push).not.toMatch(/#C9A227|#6750A4/);
    const kt = readFileSync(
      `${mobileRoot}modules/notification-reply/android/src/main/java/dev/ppipac/mobile/notifications/ReplyConfirmation.kt`,
      "utf8",
    );
    expect(kt).toContain("0xFF6750A4");
    expect(kt).not.toContain("0xFFC9A227");
  });
});
