//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  dictionaries,
  interpolate,
  LOCALES,
  normalizeLocale,
  resolveLocale,
  SUPPORTED_LOCALES,
  translate,
  TRANSLATION_KEYS,
  type TranslationKey,
} from "./locales";
import {
  buildTranslationIssueUrl,
  TRANSLATION_REPO_URL,
} from "./suggestion";

describe("locale normalization", () => {
  it("reduces a regional tag to its base language", () => {
    expect(normalizeLocale("cs-CZ")).toBe("cs");
    expect(normalizeLocale("de_DE")).toBe("de");
    expect(normalizeLocale("pt-BR")).toBe("pt");
    expect(normalizeLocale("  FR-fr  ")).toBe("fr");
    expect(normalizeLocale("sk-SK")).toBe("sk");
    expect(normalizeLocale("nl-NL")).toBe("nl");
    expect(normalizeLocale("tr_TR")).toBe("tr");
    expect(normalizeLocale("ja-JP")).toBe("ja");
    expect(normalizeLocale("ko-KR")).toBe("ko");
    expect(normalizeLocale("zh-CN")).toBe("zh");
    expect(normalizeLocale("zh-Hans-CN")).toBe("zh");
    expect(normalizeLocale("id-ID")).toBe("id");
    expect(normalizeLocale("vi-VN")).toBe("vi");
    expect(normalizeLocale("genz")).toBe("genz");
    expect(normalizeLocale("GENZ")).toBe("genz");
  });

  it("returns null for languages without a dictionary", () => {
    expect(normalizeLocale("th-TH")).toBeNull();
    expect(normalizeLocale("")).toBeNull();
    expect(normalizeLocale(null)).toBeNull();
  });

  it("falls back to English through resolveLocale", () => {
    expect(resolveLocale("th-TH")).toBe("en");
    expect(resolveLocale("uk-UA")).toBe("uk");
  });

  it("lists every supported locale exactly once", () => {
    const codes = LOCALES.map((locale) => locale.code);
    expect(codes).toEqual([...SUPPORTED_LOCALES]);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe("dictionary completeness", () => {
  it("has the same keys in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = dictionaries[locale];
      expect(Object.keys(dictionary).sort(), locale).toEqual(
        [...TRANSLATION_KEYS].sort(),
      );
    }
  });

  it("does not ship empty translations", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of TRANSLATION_KEYS) {
        expect(dictionaries[locale][key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
    }
  });

  it("never exposes a raw key for an unknown lookup", () => {
    const missing = "not.a.real.key" as TranslationKey;
    expect(translate("cs", missing)).toBe("");
    expect(translate("en", missing)).toBe("");
  });

  it("falls back to English when a locale value is blank", () => {
    const partial = {
      ...dictionaries,
      cs: { ...dictionaries.cs, "common.cancel": "   " },
    };
    expect(translate("cs", "common.cancel", undefined, partial)).toBe("Cancel");
  });
});

describe("registration limit copy", () => {
  it("describes unlimited accounts in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const hint = dictionaries[locale]["auth.maxUsersHint"];
      expect(hint, locale).toContain("0");
    }
  });

  it("never advertises the removed 1-1000 range", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of [
        "auth.maxUsersHint",
        "auth.registrationClosedHint",
        "auth.serverSectionHint",
      ] as const) {
        expect(dictionaries[locale][key], `${locale} ${key}`).not.toMatch(
          /1000/,
        );
      }
    }
  });
});

describe("M3 appearance keys", () => {
  const KEPT = [
    "appearance.scheme",
    "appearance.schemeDark",
    "appearance.schemeFollows",
    "appearance.schemeLabel",
    "appearance.schemeLight",
    "appearance.schemeSystem",
    "settings.appearance.lede",
    "settings.appearance.title",
  ];

  it("keeps only the scheme keys in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const keys = Object.keys(dictionaries[locale])
        .filter(
          (key) =>
            key.startsWith("appearance.") ||
            key.startsWith("settings.appearance."),
        )
        .sort();
      expect(keys, locale).toEqual(KEPT);
    }
  });

  it("removes legacy palette, mode and appearance-extra copy", () => {
    const legacy = /appearance\.(modeLabel|palette|custom|wallpaper|avatar|emoji|note|disclaimer|dark|light)/;
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of Object.keys(dictionaries[locale])) {
        expect(legacy.test(key), `${locale} ${key}`).toBe(false);
      }
    }
  });

  it("ships the English scheme copy", () => {
    expect(dictionaries.en["appearance.schemeSystem"]).toBe("System");
    expect(dictionaries.en["appearance.schemeLight"]).toBe("Light");
    expect(dictionaries.en["appearance.schemeDark"]).toBe("Dark");
  });
});

describe("interpolation", () => {
  it("replaces named placeholders", () => {
    expect(interpolate("Hello {name}", { name: "Ada" })).toBe("Hello Ada");
    expect(interpolate("{count} unread", { count: 3 })).toBe("3 unread");
  });

  it("leaves unknown placeholders intact", () => {
    expect(interpolate("Hi {name}", {})).toBe("Hi {name}");
    expect(interpolate("Hi {name}")).toBe("Hi {name}");
  });

  it("interpolates through the translate helper", () => {
    const cs = translate("cs", "chat.unread", { count: 7 });
    expect(cs).toBe("7 nepřečtených");
    const en = translate("en", "auth.unlockLede", { username: "alice" });
    expect(en).toContain("alice");
  });
});

describe("translation feedback URL", () => {
  const input = {
    locale: "cs",
    key: "composer.writeMessage",
    current: "Napište zprávu",
    suggested: "Napsat zprávu",
    app: "web" as const,
    version: "0.1.0",
  };

  it("opens a GitHub issue on the project repository", () => {
    const url = new URL(buildTranslationIssueUrl(input));
    expect(`${url.origin}${url.pathname}`).toBe(
      `${TRANSLATION_REPO_URL}/issues/new`,
    );
  });

  it("uses the required title and includes the report fields", () => {
    const url = new URL(buildTranslationIssueUrl(input));
    expect(url.searchParams.get("title")).toBe(
      'i18n: cs "composer.writeMessage"',
    );
    const body = url.searchParams.get("body") ?? "";
    expect(body).toContain("cs");
    expect(body).toContain("composer.writeMessage");
    expect(body).toContain("Napište zprávu");
    expect(body).toContain("Napsat zprávu");
    expect(body).toContain("web 0.1.0");
  });

  it("starts from the current string when no suggestion is given", () => {
    const url = new URL(
      buildTranslationIssueUrl({ ...input, suggested: undefined }),
    );
    const body = url.searchParams.get("body") ?? "";
    expect(body).toContain("Napište zprávu");
  });

  it("encodes quotes and newlines safely", () => {
    const url = buildTranslationIssueUrl({
      ...input,
      current: 'a "quoted"\nline',
      suggested: "",
    });
    expect(url).not.toContain("\n");
    expect(new URL(url).searchParams.get("body")).toContain('a "quoted"');
  });
});
