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

describe("mobile parity key coverage", () => {
  const parityKeys: TranslationKey[] = [
    // Polls (Beeper-style card + composer)
    "poll.votesTitle",
    "poll.viewVotes",
    "poll.selectOne",
    "poll.selectOneMore",
    "poll.multipleChoice",
    "poll.statusClosed",
    "poll.addOption",
    "poll.optionYourVote",
    "poll.noVotesSeen",
    // Offline unlock, banners and reconnecting states
    "offline.unlock",
    "offline.unlockLocal",
    "offline.bannerSynced",
    "offline.bannerNoSync",
    "offline.outboxSendNow",
    "status.stateReconnecting",
    "chat.whatsappReconnecting",
    "pairing.fail.networkTitle",
    // Seen-by / delivered / readers
    "seen.by",
    "seen.title",
    "seen.empty",
    "message.deliveryStatus",
    "message.openReadersHint",
    // Media placeholders and load errors
    "media.notificationPlaceholder",
    "media.loadFailed",
    "media.videoLoadFailed",
    "media.voiceLoadFailed",
    "media.viewOnceOpenFailed",
    "media.downloadFailed",
    "media.tapToUnmute",
    // Backup / Drive / server backup
    "backup.server.title",
    "backup.server.moveToDrive",
    "backup.server.error.offline",
    "settings.serverBackup.deleteAction",
    // WhatsApp phone pairing
    "connect.openWhatsApp",
    "connect.showCode",
    "connect.copyCodeAgain",
    "pairing.noticeTitle",
    "pairing.codeLine",
    // Accounts / offline banner / connections
    "accounts.waitingForScan",
    "accounts.pairWhatsApp",
    "common.back",
    "common.retry",
    // Link previews
    "a11y.linkPreviewOpen",
    "a11y.linkPreviewHint",
    "a11y.closeLinkPreview",
    // Details: members / media / call / labels / wallpaper
    "details.membersTab",
    "details.mediaTab",
    "details.infoTab",
    "details.editLabels",
    "details.sectionWallpaper",
    "details.chooseImage",
    "call.button",
    "contact.copyNumber",
    "member.copyHandle",
    // Voice note recording states
    "composer.pauseRecording",
    "composer.resumeRecording",
    "composer.recordingPaused",
    "composer.recordingRemaining",
    "composer.sendVoiceNote",
    "composer.discardRecording",
    "composer.recordingMinHint",
    "composer.recordingMaxReached",
    // Quiet outbox / send states
    "offline.outboxQueuedOne",
    "offline.outboxLockedOther",
    "message.queued",
    "message.retrying",
    "composer.staysOnServerTitle",
    // Saved / rules / scheduled / reminders / thread copy
    "saved.title",
    "rules.title",
    "scheduled.title",
    "reminders.title",
    "thread.title",
    // Offline unlock confirmation + settings hub search/groups/sections
    "auth.serverCheckPending",
    "settings.group.personal",
    "settings.section.chats.title",
    "settings.searchPlaceholder",
    "settings.searchClear",
    "settings.searchNoMatchTitle",
    // Voice transcription card + actions
    "voice.transcribe",
    "voice.transcribing",
    "voice.transcriptFailed",
    "voice.retry",
    "voice.machineGenerated",
    "voice.copyTranscript",
    "voice.shareTranscript",
    "voice.copied",
    "voice.copyFailed",
    "voice.transcribeUnavailable",
    "voice.transcribeOffline",
    "voice.transcribeLocked",
    "voice.transcribeAuth",
    "voice.transcribeBusy",
    "voice.transcribeTimeout",
    "voice.transcribeNotAudio",
  ];

  it("keeps every parity key present and translated in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of parityKeys) {
        expect(dictionaries[locale][key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
    }
  });

  it("translates the new voice recording states in English and Czech", () => {
    expect(dictionaries.en["composer.recordingPaused"]).toBe("Recording paused");
    expect(dictionaries.cs["composer.recordingPaused"]).toBe(
      "Nahrávání pozastaveno",
    );
    expect(dictionaries.en["composer.recordingRemaining"]).toContain("{time}");
    expect(dictionaries.cs["composer.recordingRemaining"]).toContain("{time}");
    expect(dictionaries.en["composer.recordingMinHint"]).toContain("{seconds}");
    expect(dictionaries.cs["composer.recordingMinHint"]).toContain("{seconds}");
    for (const locale of SUPPORTED_LOCALES) {
      expect(dictionaries[locale]["composer.sendVoiceNote"]?.trim()).toBeTruthy();
      expect(dictionaries[locale]["composer.discardRecording"]?.trim()).toBeTruthy();
      expect(
        dictionaries[locale]["composer.recordingMaxReached"]?.trim(),
      ).toBeTruthy();
    }
  });

  it("preserves interpolation placeholders in Czech translations", () => {
    const placeholders = (value: string) =>
      [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    for (const key of TRANSLATION_KEYS) {
      const en = dictionaries.en[key];
      const cs = dictionaries.cs[key];
      if (typeof en !== "string" || typeof cs !== "string") continue;
      expect(placeholders(cs), key).toEqual(placeholders(en));
    }
  });

  it("ships the encrypted-required migration copy in every locale", () => {
    expect(SUPPORTED_LOCALES).toHaveLength(19);
    for (const locale of SUPPORTED_LOCALES) {
      expect(
        dictionaries[locale]["auth.encryptedRequired"]?.trim(),
        locale,
      ).toBeTruthy();
    }
    expect(dictionaries.en["auth.encryptedRequired"]).toBe(
      "Encrypted storage is required. This account still uses legacy plain storage; migrate it, then sign in again.",
    );
    expect(dictionaries.cs["auth.encryptedRequired"]).toContain(
      "Vyžaduje se šifrované úložiště",
    );
    for (const locale of SUPPORTED_LOCALES.filter((code) => code !== "cs")) {
      expect(dictionaries[locale]["auth.encryptedRequired"], locale).toBe(
        dictionaries.en["auth.encryptedRequired"],
      );
    }
  });

  it("has no plain-storage option keys left", () => {
    const removed = [
      "auth.plain",
      "auth.plainModeNote",
      "auth.storagePlainOption",
      "settings.plainTitle",
      "settings.backupDrive.plainTitle",
      "settings.backupDrive.error.plainMode",
      "settings.value.plainStorage",
      "status.plainBody",
      "status.vaultPlain",
      "details.plainStorage",
      "err.plainModeUnsupported",
    ];
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of removed) {
        expect(
          (dictionaries[locale] as Record<string, string | undefined>)[key],
          `${locale} ${key}`,
        ).toBeUndefined();
      }
    }
  });

  it("ships every WhatsApp pairing recovery key in all 19 locales", () => {
    const keys = [
      "connect.alreadyLinkedTitle",
      "connect.alreadyLinkedBody",
      "connect.codeExpiredNotice",
      "connect.codeExpiryProgress",
      "connect.copyCode",
      "connect.deviceLabelNote",
      "connect.expiresSoon",
      "connect.linkedDeviceTitle",
      "connect.linkedDeviceValue",
      "connect.pairingStoppedTitle",
      "connect.pairingStoppedBody",
      "connect.refreshCode",
      "connect.refreshConfirmTitle",
      "connect.refreshConfirmBody",
      "connect.refreshConfirmAction",
      "connect.requestingCode",
      "connect.stopPairing",
      "connect.waitingForApproval",
      "connect.errors.alreadyLinked",
      "connect.errors.unsupported",
      "connect.errors.locked",
      "connect.errors.unauthorized",
      "connect.errors.unavailable",
      "connect.errors.rateLimited",
      "connect.errors.expired",
      "connect.errors.network",
      "connect.errors.refreshFailed",
      "connect.errors.stopFailed",
      "connect.errors.generic",
    ] as const;
    expect(SUPPORTED_LOCALES).toHaveLength(19);
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of keys) {
        expect(dictionaries[locale][key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
    }
    expect(dictionaries.en["connect.refreshCode"]).toBe("Get new code");
    expect(dictionaries.cs["connect.refreshCode"]).toBe("Získat nový kód");
    expect(dictionaries.en["connect.waitingForApproval"]).toContain("Waiting");
    expect(dictionaries.cs["connect.waitingForApproval"]).toContain("Čekáme");
    expect(dictionaries.en["connect.codeExpiredNotice"]).toContain("Code expired");
    expect(dictionaries.cs["connect.codeExpiredNotice"]).toContain("vypršela");
    expect(dictionaries.en["connect.pairingStoppedTitle"]).toBe("Pairing stopped");
    expect(dictionaries.cs["connect.pairingStoppedTitle"]).toBe("Párování zastaveno");
    expect(dictionaries.en["connect.errors.alreadyLinked"]).toContain("already linked");
    expect(dictionaries.cs["connect.errors.alreadyLinked"]).toContain("už propojený");
    for (const locale of SUPPORTED_LOCALES.filter((code) => code !== "cs")) {
      expect(dictionaries[locale]["connect.stopPairing"]).toBe(
        dictionaries.en["connect.stopPairing"],
      );
    }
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

describe("system activity copy", () => {
  const keys = [
    "system.activity.unknownActor",
    "system.activity.unknownTarget",
    "system.activity.memberJoined",
    "system.activity.memberAdded",
    "system.activity.memberLeft",
    "system.activity.titleChanged",
    "system.activity.photoChanged",
    "system.activity.disappearingChanged",
    "system.activity.pinnedMessage",
    "system.activity.themeChanged",
    "system.activity.nicknameChanged",
    "system.activity.created",
    "system.activity.call",
  ] as const;

  it("ships every activity label in every locale with actors and Czech translated", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dictionary = dictionaries[locale];
      for (const key of keys) {
        expect(dictionary[key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
      for (const key of keys.slice(2)) {
        expect(dictionary[key], `${locale} ${key}`).toContain("{name}");
      }
      expect(dictionary["system.activity.memberAdded"], locale).toContain(
        "{target}",
      );
      expect(dictionary["system.activity.memberAdded"], locale).not.toContain(
        "{actor}",
      );
      // English fallback for locales that do not translate activity copy yet.
      if (locale !== "cs") {
        expect(dictionary["system.activity.memberAdded"], locale).toBe(
          dictionaries.en["system.activity.memberAdded"],
        );
      }
    }
    expect(dictionaries.en["system.activity.unknownActor"]).toBe("Someone");
    expect(dictionaries.cs["system.activity.unknownActor"]).toBe("Někdo");
    expect(dictionaries.cs["system.activity.memberJoined"]).not.toBe(
      dictionaries.en["system.activity.memberJoined"],
    );
    expect(dictionaries.cs["system.activity.memberAdded"]).not.toBe(
      dictionaries.en["system.activity.memberAdded"],
    );
    for (const locale of SUPPORTED_LOCALES) {
      expect(
        dictionaries[locale]["message.systemNotice"]?.trim(),
        `${locale} message.systemNotice`,
      ).toBeTruthy();
    }
  });

  it("never ships the legacy Chat updated placeholder as copy", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of TRANSLATION_KEYS) {
        expect(dictionaries[locale][key]?.trim().toLowerCase(), `${locale} ${key}`).not.toBe(
          "chat updated.",
        );
        expect(dictionaries[locale][key]?.trim().toLowerCase(), `${locale} ${key}`).not.toBe(
          "chat updated",
        );
      }
    }
  });
});
