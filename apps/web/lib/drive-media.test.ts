import { describe, expect, it } from "vitest";

import {
  DRIVE_MEDIA_REASONS,
  DRIVE_MEDIA_STATES,
  DriveRequestGate,
  driveMediaControl,
  driveMediaMessage,
  driveMediaPercent,
  driveNeedsReconnect,
  drivePollInterval,
  driveProgressText,
  formatDriveRetryTime,
  formatDriveSize,
  parseDriveFileErrors,
  parseDriveMedia,
  parseDriveStatusExtras,
  shouldShowDriveCard,
  type DriveMediaProgress,
  type DriveStatus,
} from "./drive-media";
import { cs } from "./i18n/locales/cs";
import { en } from "./i18n/locales/en";
import { fr } from "./i18n/locales/fr";
import { ru } from "./i18n/locales/ru";
import { interpolate } from "./i18n/locales";

const MB = 1024 * 1024;

function media(patch: Partial<DriveMediaProgress> = {}): DriveMediaProgress {
  return {
    state: "running",
    reason: null,
    retry_at: null,
    total_files: 3667,
    done_files: 1234,
    pending_files: 2433,
    failed_files: 0,
    total_bytes: 1000 * MB,
    done_bytes: 580 * MB,
    pending_bytes: 420 * MB,
    failed_bytes: 0,
    last_uploaded_at: null,
    ...patch,
  };
}

function status(patch: Partial<DriveStatus> = {}): DriveStatus {
  return {
    configured: true,
    connected: true,
    google_email: "user@example.com",
    folder_id: null,
    last_backup_at: null,
    last_attempt_at: null,
    last_error_code: null,
    backup_count: 0,
    last_backup_size: null,
    auto_enabled: true,
    include_media: false,
    retention_keep: 10,
    dirty: false,
    ...patch,
  };
}

describe("status parsing", () => {
  it("adds nothing for an older server", () => {
    expect(parseDriveStatusExtras(status())).toEqual({});
    expect(parseDriveStatusExtras(null)).toEqual({});
  });

  it("keeps valid fields and drops malformed ones", () => {
    const parsed = parseDriveStatusExtras({
      media_enabled: true,
      prompt_dismissed: "no",
      disconnecting: false,
      media: { ...media(), reason: "something_new", failed_files: -2 },
    });
    expect(parsed).toEqual({
      media_enabled: true,
      disconnecting: false,
      media: media(),
    });
    expect(
      parseDriveStatusExtras({ media: { state: "future_state" } }),
    ).toEqual({});
  });

  it("parses the failed file list defensively", () => {
    expect(
      parseDriveFileErrors({
        errors: [
          { media_id: "a", size: 5, code: "integrity", at: "2026-12-28T10:00:00Z" },
          { media_id: "b", size: null, code: "brand_new" },
          { size: 1 },
          null,
        ],
      }),
    ).toEqual([
      { media_id: "a", size: 5, code: "integrity", at: "2026-12-28T10:00:00Z" },
      { media_id: "b", size: 0, code: "unknown", at: null },
    ]);
    expect(parseDriveFileErrors({})).toEqual([]);
  });

  it("categorizes media states, reasons and counts defensively", () => {
    const raw = {
      state: "waiting",
      reason: "vault_locked",
      retry_at: " 2026-12-30T10:00:00Z ",
      total_files: 2.9,
      done_files: -1,
      pending_files: Number.POSITIVE_INFINITY,
      failed_files: "3",
      total_bytes: 100,
      done_bytes: 50,
      pending_bytes: 50,
      failed_bytes: -5,
      last_uploaded_at: "   ",
    };
    expect(parseDriveMedia(raw)).toEqual({
      state: "waiting",
      reason: "vault_locked",
      retry_at: "2026-12-30T10:00:00Z",
      total_files: 2,
      done_files: 0,
      pending_files: 0,
      failed_files: 0,
      total_bytes: 100,
      done_bytes: 50,
      pending_bytes: 50,
      failed_bytes: 0,
      last_uploaded_at: null,
    });
    for (const state of DRIVE_MEDIA_STATES) {
      expect(parseDriveMedia({ ...raw, state })?.state, state).toBe(state);
    }
    for (const reason of DRIVE_MEDIA_REASONS) {
      expect(parseDriveMedia({ ...raw, reason })?.reason, reason).toBe(reason);
    }
    expect(parseDriveMedia({ ...raw, reason: "new_reason" })?.reason).toBeNull();
    expect(parseDriveMedia({ ...raw, state: "unknown" })).toBeUndefined();
    expect(parseDriveMedia(null)).toBeUndefined();
  });
});

describe("chat list card", () => {
  const fresh = status({ connected: false, prompt_dismissed: false });
  const context = { storageMode: "encrypted", dismissedThisSession: false };

  it("invites only somebody who never connected", () => {
    expect(shouldShowDriveCard(fresh, context)).toBe(true);
    for (const patch of [
      { configured: false },
      { connected: true },
      { disconnecting: true },
      { prompt_dismissed: true },
      { prompt_dismissed: undefined },
      { last_error_code: "reconnect_required" },
      { media: media({ state: "blocked", reason: "access_revoked" }) },
    ] satisfies Partial<DriveStatus>[]) {
      expect(
        shouldShowDriveCard({ ...fresh, ...patch }, context),
        JSON.stringify(patch),
      ).toBe(false);
    }
  });

  it("stays hidden while loading, after Not now, and in plain mode", () => {
    expect(shouldShowDriveCard(null, context)).toBe(false);
    expect(
      shouldShowDriveCard(fresh, { ...context, dismissedThisSession: true }),
    ).toBe(false);
    expect(
      shouldShowDriveCard(fresh, { ...context, storageMode: "plain" }),
    ).toBe(false);
  });

  it("recognizes a lost connection from either field", () => {
    expect(driveNeedsReconnect(status())).toBe(false);
    expect(
      driveNeedsReconnect(status({ last_error_code: "invalid_grant" })),
    ).toBe(true);
  });
});

describe("polling", () => {
  const poll = (patch: Partial<DriveStatus>, visible = true) =>
    drivePollInterval(status(patch), { visible });

  it("is fast while work runs and slow while it waits", () => {
    expect(poll({ media: media() })).toBe(5_000);
    expect(poll({ connected: false, disconnecting: true })).toBe(5_000);
    expect(poll({ media: media({ state: "waiting" }) })).toBe(30_000);
    expect(poll({ media: media({ state: "idle" }) })).toBe(30_000);
  });

  it("stops when hidden, finished, paused, blocked or disconnected", () => {
    expect(poll({ media: media() }, false)).toBeNull();
    expect(poll({ disconnecting: true }, false)).toBeNull();
    for (const state of ["done", "paused", "blocked", "off"] as const) {
      expect(poll({ media: media({ state }) }), state).toBeNull();
    }
    expect(
      poll({ media: media({ state: "idle", pending_files: 0 }) }),
    ).toBeNull();
    expect(poll({ connected: false })).toBeNull();
    expect(drivePollInterval(null, { visible: true })).toBeNull();
  });

  it("follows a pending message backup and an older server slowly", () => {
    expect(poll({ media: media({ state: "done" }), dirty: true })).toBe(30_000);
    expect(poll({})).toBe(30_000);
  });

  it("looks closely right after file backup was switched on", () => {
    expect(
      drivePollInterval(
        status({ media: media({ state: "idle", pending_files: 0 }) }),
        { visible: true, settling: true },
      ),
    ).toBe(5_000);
  });

  it("stops once the backup policy has nothing left to follow", () => {
    expect(poll({ media: media({ state: "off" }) })).toBeNull();
    expect(poll({ media: media({ state: "paused" }) })).toBeNull();
    expect(
      poll({ media: media({ state: "blocked", reason: "drive_full" }) }),
    ).toBeNull();
    expect(
      poll({
        media: media({ state: "done", pending_files: 0 }),
        auto_enabled: false,
        dirty: true,
      }),
    ).toBeNull();
    expect(poll({ media: media({ state: "idle", pending_files: 1 }) })).toBe(
      30_000,
    );
    expect(poll({ disconnecting: true, connected: false })).toBe(5_000);
  });
});

describe("state messages", () => {
  it("has an existing text for every state and reason", () => {
    for (const state of DRIVE_MEDIA_STATES) {
      for (const reason of [null, ...DRIVE_MEDIA_REASONS]) {
        const message = driveMediaMessage(media({ state, reason }));
        if (state === "off") expect(message).toBeNull();
        else expect(en[message!.key], `${state} ${reason}`).toBeTruthy();
      }
    }
  });

  it("offers the action that actually helps", () => {
    const action = (patch: Partial<DriveMediaProgress>) =>
      driveMediaMessage(media({ state: "blocked", ...patch }))?.action;
    expect(action({ reason: "access_revoked" })).toBe("reconnect");
    expect(action({ reason: "drive_full" })).toBe("retry");
    expect(action({ reason: null })).toBe("retry");
    expect(action({ reason: "vault_locked" })).toBeNull();
    expect(action({ state: "waiting", reason: "rate_limited" })).toBeNull();
  });

  it("keeps waiting and blocked reasons distinct and actionable", () => {
    expect(driveMediaMessage(media({ state: "waiting", reason: null }))).toEqual(
      { key: "settings.backupDrive.media.waiting", tone: "info", action: null },
    );
    expect(
      driveMediaMessage(media({ state: "blocked", reason: "rate_limited" })),
    ).toEqual({
      key: "settings.backupDrive.media.blocked",
      tone: "warn",
      action: "retry",
    });
    expect(
      driveMediaMessage(media({ state: "blocked", reason: "offline" })),
    ).toEqual({
      key: "settings.backupDrive.media.blocked",
      tone: "warn",
      action: "retry",
    });
    expect(
      driveMediaMessage(media({ state: "waiting", reason: "vault_locked" })),
    ).toEqual({
      key: "settings.backupDrive.media.locked",
      tone: "warn",
      action: null,
    });
    expect(driveMediaMessage(media({ state: "paused" }))).toEqual({
      key: "settings.backupDrive.media.paused",
      tone: "info",
      action: null,
    });
    expect(
      driveMediaMessage(media({ state: "done", pending_files: 2, failed_files: 0 }))
        ?.key,
    ).toBe("settings.backupDrive.media.idle");
  });

  it("does not claim everything is saved when files failed", () => {
    const done = (patch: Partial<DriveMediaProgress>) =>
      driveMediaMessage(media({ state: "done", pending_files: 0, ...patch }))
        ?.key;
    expect(done({})).toBe("settings.backupDrive.media.done");
    expect(done({ failed_files: 3 })).toBe(
      "settings.backupDrive.media.doneExcept",
    );
    expect(done({ failed_files: 3, done_files: 0 })).toBe(
      "settings.backupDrive.media.blocked",
    );
    expect(done({ total_files: 0, done_files: 0 })).toBe(
      "settings.backupDrive.media.empty",
    );
  });

  it("offers pause or continue only when it does something", () => {
    const control = (patch: Partial<DriveMediaProgress>) =>
      driveMediaControl(media(patch));
    expect(control({})).toBe("pause");
    expect(control({ state: "waiting" })).toBe("pause");
    expect(control({ state: "paused" })).toBe("resume");
    expect(control({ state: "idle" })).toBe("pause");
    expect(control({ state: "idle", pending_files: 0 })).toBeNull();
    expect(control({ state: "blocked" })).toBeNull();
    expect(control({ state: "done" })).toBeNull();
  });
});

describe("progress", () => {
  type Dictionary = Record<keyof typeof en, string>;
  const say = (
    dictionary: Dictionary,
    locale: string,
    patch: Partial<DriveMediaProgress> = {},
  ) =>
    driveProgressText(media(patch), locale, (key, params) =>
      interpolate(dictionary[key], params),
    ).replace(/[\u00a0\u202f]/g, " ");

  it("uses local numbers, sizes and word forms", () => {
    expect(say(en, "en")).toBe("1,234 of 3,667 files uploaded, 420 MB left");
    expect(say(cs, "cs")).toBe("Nahráno 1 234 z 3 667 souborů, zbývá 420 MB");
    expect(say(ru, "ru", { total_files: 3661 })).toBe(
      "Загружено 1 234 из 3 661 файла, осталось 420 МБ",
    );
    expect(say(ru, "ru", { total_files: 3611 })).toContain("файлов");
    expect(say(fr, "fr", { done_files: 1 })).toBe(
      "1 fichier envoyé sur 3 667, reste 420 Mo",
    );
    expect(say(en, "genz")).toContain("1,234 of 3,667");
  });

  it("drops the remaining size once nothing is waiting", () => {
    expect(
      say(cs, "cs", { total_files: 1, done_files: 1, pending_files: 0 }),
    ).toBe("Nahráno 1 z 1 souboru");
  });

  it("formats sizes with a local decimal separator and local units", () => {
    expect(formatDriveSize(1.5 * MB, "cs")).toBe("1,5 MB");
    expect(formatDriveSize(1024, "fr")).toBe("1 Ko");
    expect(formatDriveSize(2 * MB, "ru")).toBe("2 МБ");
    expect(formatDriveSize(0, "en")).toBe("0 B");
    expect(formatDriveSize(-5, "en")).toBe("0 B");
    expect(formatDriveSize(Number.NaN, "en")).toBe("0 B");
  });

  it("never shows 100 % before the last file", () => {
    expect(driveMediaPercent(media())).toBe(58);
    expect(driveMediaPercent(media({ done_bytes: 1000 * MB }))).toBe(99);
    expect(
      driveMediaPercent(media({ done_files: 3667, done_bytes: 1000 * MB })),
    ).toBe(100);
    expect(
      driveMediaPercent(
        media({ total_bytes: 0, total_files: 10, done_files: 4, done_bytes: 0 }),
      ),
    ).toBe(40);
    expect(driveMediaPercent(media({ total_files: 0, total_bytes: 0 }))).toBe(0);
  });

  it("drops the remaining size when only the byte count is zero", () => {
    expect(
      say(en, "en", {
        total_files: 1,
        done_files: 1,
        pending_files: 1,
        pending_bytes: 0,
      }),
    ).toBe("1 of 1 file uploaded");
  });

  it("shows the next try only while it is ahead", () => {
    const now = new Date(2026, 11, 28, 10, 0);
    const at = (date: Date, state: DriveMediaProgress["state"] = "waiting") =>
      formatDriveRetryTime(
        media({ state, retry_at: date.toISOString() }),
        now,
        "cs",
      );
    expect(at(new Date(2026, 11, 28, 14, 30))).toBe("14:30");
    expect(at(new Date(2026, 11, 29, 9, 5))).toMatch(/29.*9:05/);
    expect(at(new Date(2026, 11, 28, 9, 0))).toBeNull();
    expect(at(new Date(2026, 11, 28, 14, 30), "running")).toBeNull();
    expect(
      formatDriveRetryTime(
        media({ state: "waiting", retry_at: "soon" }),
        now,
        "cs",
      ),
    ).toBeNull();
  });
});

describe("request order", () => {
  it("allows one status request at a time", () => {
    const gate = new DriveRequestGate();
    const first = gate.startPoll();
    expect(first).not.toBeNull();
    expect(gate.startPoll()).toBeNull();
    expect(gate.finishPoll(first!)).toBe(true);
    expect(gate.startPoll()).not.toBeNull();
  });

  it("drops a poll that overlaps an action on either side", () => {
    const gate = new DriveRequestGate();
    const before = gate.startPoll()!;
    const action = gate.startAction();
    expect(gate.finishPoll(before)).toBe(false);
    const during = gate.startPoll()!;
    expect(gate.finishAction(action)).toBe(true);
    expect(gate.finishPoll(during)).toBe(false);
  });

  it("keeps only the newest of two actions", () => {
    const gate = new DriveRequestGate();
    const older = gate.startAction();
    const newer = gate.startAction();
    expect(gate.finishAction(older)).toBe(false);
    expect(gate.finishAction(newer)).toBe(true);
  });

  it("ignores everything asked for before the screen closed", () => {
    const gate = new DriveRequestGate();
    const poll = gate.startPoll()!;
    const action = gate.startAction();
    gate.close();
    expect(gate.finishAction(action)).toBe(false);
    gate.open();
    const next = gate.startPoll();
    expect(next).not.toBeNull();
    expect(gate.finishPoll(poll)).toBe(false);
    expect(gate.startPoll()).toBeNull();
    expect(gate.finishPoll(next!)).toBe(true);
  });
});
