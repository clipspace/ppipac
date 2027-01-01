//Co-created by ai DeepSeek V4.1 Flash 1017
import { beforeAll, describe, expect, it } from "vitest";

import {
  dictionaries,
  detectDeviceLocale,
  interpolate,
  loadAllDictionaries,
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

beforeAll(async () => {
  // Production loads only the active locale; parity checks inspect them all.
  await loadAllDictionaries();
});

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

  it("detects a device locale or falls back to a supported one", () => {
    const detected = detectDeviceLocale();
    expect(SUPPORTED_LOCALES).toContain(detected);
  });
});

describe("dictionary completeness", () => {
  it("has the same keys in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = dictionaries[locale] ?? {};
      expect(Object.keys(dictionary).sort(), locale).toEqual(
        [...TRANSLATION_KEYS].sort(),
      );
    }
  });

  it("does not ship empty translations", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of TRANSLATION_KEYS) {
        expect(dictionaries[locale]?.[key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
    }
  });

  it("removed every plain storage option and keeps legacy migration copy in every locale", () => {
    const removed = [
      "auth.plainModeNote",
      "auth.storageExplain",
      "auth.storagePlainOption",
      "auth.storagePlainHint",
      "auth.plain",
      "auth.registerPlainNote",
      "auth.storageModeLabel",
      "auth.registerEncryptedNote",
      "auth.noEncryptionAtRest",
      "settings.plainTitle",
      "settings.plainBody",
      "settings.vaultPlainBody",
      "settings.value.plainStorage",
      "settings.account.plainWarning",
      "settings.account.plainNotice",
      "status.vaultPlain",
      "status.plainBody",
      "details.plainStorage",
      "details.plainWarning",
      "err.plainModeUnsupported",
      "settings.backupDrive.plainTitle",
      "settings.backupDrive.plainBody",
      "settings.backupDrive.error.plainMode",
      "backup.server.error.plainMode",
    ] as const;
    const added = [
      "auth.plainMigrationRequired",
      "entry.storageUnsupported",
      "err.encryptedRequired",
      "settings.backupDrive.error.storageRequired",
      "backup.server.error.storageRequired",
    ] as const;
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = (dictionaries[locale] ?? {}) as Record<string, string>;
      for (const key of removed) {
        expect(dictionary[key], `${locale} ${key}`).toBeUndefined();
      }
      for (const key of added) {
        expect(dictionary[key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
    }
    expect(dictionaries.cs?.["auth.plainMigrationRequired"]).not.toBe(
      dictionaries.en?.["auth.plainMigrationRequired"],
    );
    expect(dictionaries.en?.["auth.plainMigrationRequired"]).toContain(
      "unencrypted storage",
    );
    expect(dictionaries.en?.["err.encryptedRequired"]).toContain(
      "Encrypted storage is required",
    );
  });

  it("ships friendly playback error copy in every locale", () => {
    const keys = [
      "playback.error.offline",
      "playback.error.expired",
      "playback.error.notFound",
      "playback.error.unsupported",
      "experimental.reels.playbackFailed",
      "a11y.videoCouldNotPlay",
    ] as const;
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of keys) {
        const copy = dictionaries[locale]?.[key]?.trim() ?? "";
        expect(copy, `${locale} ${key}`).toBeTruthy();
        expect(copy).not.toMatch(/Exception|UnknownHost|https?:\/\//i);
      }
    }
    expect(dictionaries.cs?.["playback.error.offline"]).not.toBe(
      dictionaries.en?.["playback.error.offline"],
    );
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

  it("keeps view-once media labels usable for photo and video in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(
        dictionaries[locale]?.["format.viewOnceMedia"],
        locale,
      ).toContain("{kind}");
      expect(dictionaries[locale]?.["media.kind.video"]?.trim(), locale).toBeTruthy();
      expect(dictionaries[locale]?.["media.kind.photo"]?.trim(), locale).toBeTruthy();
    }
  });

  it("has typing-bubble labels with every interpolation placeholder in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = dictionaries[locale] ?? {};
      expect(dictionary["chat.typing"]?.trim(), locale).toBeTruthy();
      expect(dictionary["chat.typingOne"], locale).toContain("{name}");
      expect(dictionary["chat.typingTwo"], locale).toContain("{first}");
      expect(dictionary["chat.typingTwo"], locale).toContain("{second}");
      expect(dictionary["chat.typingMany"], locale).toContain("{name}");
      expect(dictionary["chat.typingMany"], locale).toContain("{count}");
    }
    expect(dictionaries.en?.["chat.typingOne"]).toBe("{name} is typing…");
    expect(dictionaries.cs?.["chat.typingOne"]).toBe("{name} píše…");
    expect(dictionaries.cs?.["chat.typingTwo"]).toBe(
      "{first} a {second} píšou…",
    );
  });

  it("has recording-pill copy with working placeholders in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = dictionaries[locale] ?? {};
      for (const key of [
        "composer.recordingPaused",
        "composer.recordingRemaining",
        "composer.recordingClockLabel",
        "composer.recordingTooShort",
        "composer.recordingMaxReached",
        "composer.sendVoiceNote",
      ] as const) {
        expect(dictionary[key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
      expect(dictionary["composer.recordingRemaining"], locale).toContain(
        "{remaining}",
      );
      expect(dictionary["composer.recordingClockLabel"], locale).toContain(
        "{elapsed}",
      );
      expect(dictionary["composer.recordingClockLabel"], locale).toContain(
        "{remaining}",
      );
    }
    expect(dictionaries.en?.["composer.recordingPaused"]).toBe("Paused");
    expect(dictionaries.cs?.["composer.recordingPaused"]).toBe("Pozastaveno");
    expect(dictionaries.cs?.["composer.recordingTooShort"]).not.toBe(
      dictionaries.en?.["composer.recordingTooShort"],
    );
  });

  it("has localized private-reply fallback and quote-jump copy in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = dictionaries[locale] ?? {};
      for (const key of [
        "privateReply.sourceLabel",
        "privateReply.sourceLabelNoGroup",
        "privateReply.fallbackQuote",
        "privateReply.fallbackQuoteNoGroup",
        "privateReply.fallbackNotice",
        "chat.privateReplySourceUnavailable",
        "message.privateReplyJump",
        "message.privateReplyJumpNoGroup",
      ] as const) {
        expect(dictionary[key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
      expect(dictionary["privateReply.fallbackQuote"], locale).toContain(
        "{sender}",
      );
      expect(dictionary["privateReply.fallbackQuote"], locale).toContain(
        "{group}",
      );
      expect(dictionary["privateReply.fallbackQuote"], locale).toContain(
        "{text}",
      );
      expect(dictionary["message.privateReplyJump"], locale).toContain(
        "{sender}",
      );
      expect(dictionary["message.privateReplyJump"], locale).toContain(
        "{group}",
      );
    }
    expect(dictionaries.cs?.["chat.privateReplySourceUnavailable"]).not.toBe(
      dictionaries.en?.["chat.privateReplySourceUnavailable"],
    );
    expect(dictionaries.cs?.["message.privateReplyJump"]).not.toBe(
      dictionaries.en?.["message.privateReplyJump"],
    );
    expect(dictionaries.cs?.["privateReply.fallbackNotice"]).not.toBe(
      dictionaries.en?.["privateReply.fallbackNotice"],
    );
  });

  it("has transcription copy in every locale with Czech translated and no hardcoded bridge label", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = dictionaries[locale] ?? {};
      for (const key of [
        "offline.transcribe",
        "voice.transcribe",
        "voice.transcribing",
        "voice.transcript",
        "voice.transcriptLabel",
        "voice.showTranscript",
        "voice.hideTranscript",
        "voice.transcriptionFailed",
        "voice.transcriptionRetry",
        "voice.transcriptionLocked",
        "voice.transcriptionNotAudio",
        "voice.transcriptionUnavailable",
        "voice.transcriptionUnsupported",
        "voice.transcriptionTooLarge",
        "voice.transcriptionRateLimited",
        "voice.transcriptionTimeout",
        "voice.copyTranscript",
        "voice.shareTranscript",
        "voice.transcriptCopied",
        "voice.messageLabel",
        "voice.openInAudioApp",
      ] as const) {
        expect(dictionary[key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
      expect(dictionary["voice.transcriptLabel"], locale).not.toMatch(/bridge/i);
    }
    expect(dictionaries.en?.["voice.transcribe"]).toBe("Transcribe");
    expect(dictionaries.cs?.["voice.transcribe"]).toBe("Přepsat");
    expect(dictionaries.cs?.["voice.transcribing"]).toBe("Přepisuji…");
    expect(dictionaries.cs?.["voice.transcriptLabel"]).not.toBe(
      dictionaries.en?.["voice.transcriptLabel"],
    );
    expect(dictionaries.cs?.["offline.transcribe"]).not.toBe(
      dictionaries.en?.["offline.transcribe"],
    );
  });

  it("has neutral loading placeholder copy in every locale with Czech translated", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(
        dictionaries[locale]?.["media.notificationPlaceholder"]?.trim(),
        locale,
      ).toBeTruthy();
      expect(
        dictionaries[locale]?.["media.notificationPlaceholder"],
        locale,
      ).not.toMatch(/chat refreshes/i);
    }
    expect(dictionaries.cs?.["media.notificationPlaceholder"]).toBe(
      "Načítám přílohu…",
    );
    expect(dictionaries.cs?.["media.notificationPlaceholder"]).not.toBe(
      dictionaries.en?.["media.notificationPlaceholder"],
    );
    expect(dictionaries.en?.["media.notificationPlaceholder"]).toBe(
      "Loading attachment…",
    );
  });
});

describe("welcome copy", () => {
  it("does not hard-code the number of looks in any locale", () => {
    const counts =
      /four|quatre|cuatro|vier|quattro|cztery|quatro|dört|четыре|чотири|čtyři|štyri|4 つ|네 가지|四种|bốn/i;
    for (const locale of SUPPORTED_LOCALES) {
      expect(dictionaries[locale]?.["welcome.lede"], locale).not.toMatch(counts);
    }
  });

  it("separates YORD from the imitation looks in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(dictionaries[locale]?.["welcome.originalNote"], locale).toContain(
        "YORD",
      );
    }
  });
});

describe("registration limit copy", () => {
  it("describes unlimited accounts in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const hint = dictionaries[locale]?.["auth.maxUsersHint"];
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
        expect(dictionaries[locale]?.[key], `${locale} ${key}`).not.toMatch(
          /1000/,
        );
      }
    }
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
    app: "mobile" as const,
    version: "0.3.1",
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
    expect(body).toContain("mobile 0.3.1");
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


describe("share copy", () => {
  const keys = [
    "common.share",
    "media.share",
    "chat.action.share",
    "chat.shareMessage",
    "chat.shareMessageFailed",
    "share.fromChat",
    "share.copied",
    "share.failed",
    "share.dismissed",
    "share.preparing",
    "share.nothingToShare",
    "voice.shareAudio",
    "voice.shareAudioFailed",
    "voice.transcriptShareHeader",
    "poll.share",
    "contact.shareContact",
    "details.share",
    "experimental.actions.share",
    "experimental.actions.shareHint",
  ] as const;

  it("ships every share label in every locale with Czech translated", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = dictionaries[locale] ?? {};
      for (const key of keys) {
        expect(dictionary[key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
      expect(dictionary["share.fromChat"], locale).toContain("{sender}");
      expect(dictionary["share.fromChat"], locale).toContain("{chat}");
    }
    expect(dictionaries.en?.["chat.action.share"]).toBe("Share");
    expect(dictionaries.cs?.["chat.action.share"]).toBe("Sdílet");
    expect(dictionaries.cs?.["common.share"]).toBe("Sdílet");
    expect(dictionaries.cs?.["share.failed"]).not.toBe(
      dictionaries.en?.["share.failed"],
    );
  });
});

describe("system activity copy", () => {
  const keys = [
    "message.activity.unknownActor",
    "message.activity.memberJoined",
    "message.activity.memberLeft",
    "message.activity.titleChanged",
    "message.activity.photoChanged",
    "message.activity.disappearingChanged",
    "message.activity.pinnedMessage",
    "message.activity.themeChanged",
    "message.activity.created",
    "message.activity.memberAdded",
    "message.activity.nicknameChanged",
    "message.activity.call",
  ] as const;

  it("ships every activity label in every locale with actors and Czech translated", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = dictionaries[locale] ?? {};
      for (const key of keys) {
        expect(dictionary[key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
      for (const key of keys.slice(1)) {
        expect(dictionary[key], `${locale} ${key}`).toContain("{name}");
      }
      expect(dictionary["message.activity.memberAdded"], `${locale} target`).toContain(
        "{target}",
      );
    }
    expect(dictionaries.en?.["message.activity.unknownActor"]).toBe("Someone");
    expect(dictionaries.cs?.["message.activity.unknownActor"]).toBe("Někdo");
    expect(dictionaries.cs?.["message.activity.memberJoined"]).not.toBe(
      dictionaries.en?.["message.activity.memberJoined"],
    );
  });
});
