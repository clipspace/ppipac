import { describe, expect, it } from "vitest";

import {
  DRIVE_POLL_FAST_MS,
  DRIVE_POLL_SLOW_MS,
  drivePollInterval,
  parseDriveOffload,
  parseDriveStatusExtras,
  type DriveFetchBack,
  type DriveOffload,
  type DriveStatus,
} from "./drive-media";
import {
  canFetchBack,
  fetchBackEndKey,
  fetchBackMessage,
  fetchBackPercent,
  fetchBackProgressText,
  filesAndSize,
  mediaErrorKey,
  mediaErrorKeyFromBody,
  offloadErrorText,
  offloadMessage,
  onlyOnDrive,
} from "./drive-offload";
import { en } from "./i18n/locales/en";

const O = "settings.backupDrive.offload";

function offload(patch: Partial<DriveOffload> = {}): DriveOffload {
  return {
    enabled: true,
    older_than_days: 30,
    state: "idle",
    reason: null,
    files: 10,
    bytes: 4096,
    lost_files: 0,
    lost_bytes: 0,
    fetch_back: null,
    ...patch,
  };
}

function back(patch: Partial<DriveFetchBack> = {}): DriveFetchBack {
  return {
    then: "keep",
    remove_files: false,
    state: "running",
    reason: null,
    retry_at: null,
    done_files: 3,
    total_files: 10,
    done_bytes: 25,
    total_bytes: 100,
    needed_bytes: 75,
    free_bytes: 1000,
    ...patch,
  };
}

const t = (key: string, params: Record<string, string | number> = {}) =>
  String((en as Record<string, string>)[key]).replace(/\{(\w+)\}/g, (_, name) =>
    String(params[name]),
  );

describe("offload status", () => {
  it("is absent for an older server", () => {
    expect(parseDriveStatusExtras({ media_enabled: true })).not.toHaveProperty(
      "offload",
    );
    expect(parseDriveOffload({ state: "idle" })).toBeUndefined();
    expect(parseDriveOffload({ enabled: true, state: "new" })).toBeUndefined();
  });

  it("reads the state and the way back", () => {
    const parsed = parseDriveStatusExtras({
      offload: { ...offload(), fetch_back: back({ then: "disconnect" }) },
    }).offload;
    expect(parsed?.files).toBe(10);
    expect(parsed?.fetch_back?.then).toBe("disconnect");
    expect(parseDriveOffload({ ...offload(), files: "x" })?.files).toBe(0);
  });

  it("uses the 30-day selection limit and parses the way back defensively", () => {
    const parsed = parseDriveOffload({
      enabled: false,
      state: "off",
      older_than_days: 0,
      files: -2,
      bytes: 1.9,
      lost_files: -1,
      lost_bytes: "many",
      fetch_back: {
        state: "blocked",
        then: "disconnect",
        reason: " files_lost ",
        remove_files: 1,
        retry_at: " 2026-12-30T10:00:00Z ",
        done_files: 2.7,
        total_files: -3,
        done_bytes: 10,
        total_bytes: 20,
        needed_bytes: 5,
        free_bytes: 100,
      },
    });
    expect(parsed).toEqual({
      enabled: false,
      older_than_days: 30,
      state: "off",
      reason: null,
      files: 0,
      bytes: 1,
      lost_files: 0,
      lost_bytes: 0,
      fetch_back: {
        then: "disconnect",
        remove_files: false,
        state: "blocked",
        reason: "files_lost",
        retry_at: "2026-12-30T10:00:00Z",
        done_files: 2,
        total_files: 0,
        done_bytes: 10,
        total_bytes: 20,
        needed_bytes: 5,
        free_bytes: 100,
      },
    });
    expect(parseDriveOffload({ ...offload(), older_than_days: 7 })?.older_than_days).toBe(7);
    expect(
      parseDriveOffload({ ...offload(), fetch_back: { state: "future" } })?.fetch_back,
    ).toBeNull();
    expect(
      parseDriveOffload({
        ...offload(),
        fetch_back: { state: "running", then: "other" },
      })?.fetch_back?.then,
    ).toBe("keep");
  });

  it("is polled only while something moves", () => {
    const status = (value: DriveOffload) =>
      ({
        connected: true,
        media: { state: "done", pending_files: 0 },
        offload: value,
      }) as unknown as DriveStatus;
    const at = (value: DriveOffload) =>
      drivePollInterval(status(value), { visible: true });
    expect(at(offload())).toBeNull();
    expect(at(offload({ state: "running" }))).toBe(DRIVE_POLL_SLOW_MS);
    expect(at(offload({ fetch_back: back() }))).toBe(DRIVE_POLL_FAST_MS);
    expect(at(offload({ fetch_back: back({ state: "waiting" }) }))).toBe(
      DRIVE_POLL_SLOW_MS,
    );
    expect(
      drivePollInterval(status(offload({ fetch_back: back() })), {
        visible: false,
      }),
    ).toBeNull();
  });
});

describe("offload messages", () => {
  it("explains every reason the server gives", () => {
    const waits = [
      "vault_locked",
      "offline",
      "rate_limited",
      "access_revoked",
      "paused",
      "restoring",
      "no_recent_archive",
    ].map((reason) => offloadMessage(offload({ state: "waiting", reason }))?.key);
    expect(new Set(waits).size).toBe(waits.length);
    expect(waits).not.toContain(`${O}.wait.other`);
    expect(
      offloadMessage(offload({ state: "waiting", reason: "later" }))?.key,
    ).toBe(`${O}.wait.other`);
    expect(offloadMessage(offload({ state: "off" }))).toBeNull();
  });

  it("maps every wait reason to the right tone and action", () => {
    const wait = (reason: string) =>
      offloadMessage(offload({ state: "waiting", reason }));
    expect(wait("vault_locked")).toEqual({
      key: `${O}.wait.locked`,
      tone: "warn",
      action: null,
    });
    expect(wait("offline")).toEqual({
      key: `${O}.wait.offline`,
      tone: "info",
      action: null,
    });
    expect(wait("rate_limited")).toEqual({
      key: `${O}.wait.rateLimited`,
      tone: "info",
      action: null,
    });
    expect(wait("access_revoked")).toEqual({
      key: "settings.backupDrive.media.accessRevoked",
      tone: "warn",
      action: "reconnect",
    });
    expect(wait("paused")).toEqual({
      key: `${O}.wait.paused`,
      tone: "warn",
      action: null,
    });
    expect(wait("restoring")).toEqual({
      key: `${O}.wait.restoring`,
      tone: "info",
      action: null,
    });
    expect(wait("no_recent_archive")).toEqual({
      key: `${O}.wait.noArchive`,
      tone: "warn",
      action: null,
    });
    expect(wait("server_disk_full")).toEqual({
      key: `${O}.back.diskFull`,
      tone: "warn",
      action: null,
    });
    expect(wait("later")).toEqual({
      key: `${O}.wait.other`,
      tone: "info",
      action: null,
    });
  });

  it("asks before it goes on after a failed test download", () => {
    expect(
      offloadMessage(offload({ state: "stopped", reason: "sample_failed" })),
    ).toEqual({ key: `${O}.stopped`, tone: "warn", action: "resume" });
  });

  it("shows a way out when the files cannot come back", () => {
    const action = (reason: string) =>
      fetchBackMessage(back({ state: "blocked", reason })).action;
    expect(action("access_revoked")).toBe("reconnect");
    expect(action("drive_not_connected")).toBe("reconnect");
    expect(action("files_lost")).toBe("disconnect");
  });

  it("explains bringing files back while it waits", () => {
    expect(fetchBackMessage(back())).toEqual({
      key: `${O}.back.running`,
      tone: "info",
      action: null,
    });
    expect(fetchBackMessage(back({ state: "waiting", reason: "vault_locked" }))).toEqual(
      { key: `${O}.wait.locked`, tone: "warn", action: null },
    );
    expect(
      fetchBackMessage(back({ state: "waiting", reason: "server_disk_full" })),
    ).toEqual({ key: `${O}.back.diskFull`, tone: "warn", action: null });
    expect(fetchBackMessage(back({ state: "waiting", reason: "later" }))).toEqual(
      { key: `${O}.wait.other`, tone: "info", action: null },
    );
    expect(
      fetchBackMessage(back({ state: "blocked", reason: "drive_not_connected" })),
    ).toEqual({
      key: "settings.backupDrive.error.notConnected",
      tone: "warn",
      action: "reconnect",
    });
    expect(
      fetchBackMessage(back({ state: "blocked", reason: "something_else" })),
    ).toEqual({
      key: "settings.backupDrive.media.accessRevoked",
      tone: "warn",
      action: "reconnect",
    });
  });

  it("says what happens to Drive afterwards", () => {
    expect(fetchBackEndKey(back())).toBeNull();
    expect(fetchBackEndKey(back({ then: "disconnect" }))).toBe(
      `${O}.back.thenDisconnect`,
    );
    expect(
      fetchBackEndKey(back({ then: "disconnect", remove_files: true })),
    ).toBe(`${O}.back.thenRemove`);
    expect(fetchBackEndKey(back({ then: "keep", remove_files: true }))).toBeNull();
  });

  it("does not claim to be done early", () => {
    expect(fetchBackPercent(back())).toBe(25);
    expect(fetchBackPercent(back({ done_bytes: 100, done_files: 9 }))).toBe(99);
    expect(fetchBackPercent(back({ total_bytes: 0, total_files: 0 }))).toBe(0);
    expect(
      fetchBackPercent(
        back({ total_bytes: 0, total_files: 10, done_files: 4, done_bytes: 0 }),
      ),
    ).toBe(40);
    expect(
      fetchBackPercent(
        back({ done_files: 10, total_files: 10, done_bytes: 200, total_bytes: 100 }),
      ),
    ).toBe(100);
  });

  it("formats localized progress and file amounts", () => {
    expect(fetchBackProgressText(back(), "en", t)).toBe(
      "3 of 10 files (25 B of 100 B)",
    );
    expect(filesAndSize(120, 5 * 1024 * 1024, "cs")).toEqual({
      files: "120",
      size: "5 MB",
    });
  });

  it("offers bringing back only when there is something to bring", () => {
    expect(canFetchBack(undefined)).toBe(false);
    expect(canFetchBack(offload({ files: 0 }))).toBe(false);
    expect(canFetchBack(offload({ fetch_back: back() }))).toBe(false);
    expect(canFetchBack(offload({ enabled: false }))).toBe(true);
    expect(canFetchBack(offload())).toBe(true);
  });
});

describe("refused requests", () => {
  const refusal = { files: 10, bytes: 456, lost_files: 0 };

  it("reads what a disconnect would take away from both clients", () => {
    const code = "files_only_on_drive";
    const expected = { files: 10, bytes: 456, lost: false };
    expect(onlyOnDrive({ code, details: refusal }, undefined)).toEqual(expected);
    expect(
      onlyOnDrive({ code, body: { error: { details: refusal } } }, undefined),
    ).toEqual(expected);
    expect(onlyOnDrive({ code }, offload())).toEqual({
      files: 10,
      bytes: 4096,
      lost: false,
    });
    expect(onlyOnDrive({ code: "locked" }, offload())).toBeNull();
    expect(
      onlyOnDrive(
        {
          code: "files_only_on_drive",
          details: { files: 3.9, bytes: 4.9, lost_files: 0 },
        },
        offload(),
      ),
    ).toEqual({ files: 3, bytes: 4, lost: false });
    expect(
      onlyOnDrive(
        { code: "files_only_on_drive", details: { files: 1, bytes: -5 } },
        offload(),
      ),
    ).toEqual({ files: 1, bytes: 4096, lost: false });
  });

  it("does not offer to bring back what is gone", () => {
    expect(
      onlyOnDrive(
        {
          code: "files_only_on_drive",
          details: { files: 0, bytes: 0, lost_files: 2 },
        },
        offload({ files: 0, lost_files: 2, lost_bytes: 7 }),
      ),
    ).toEqual({ files: 2, bytes: 7, lost: true });
  });

  it("names the missing space", () => {
    const code = "server_disk_full";
    expect(
      offloadErrorText(
        { code, details: { needed_bytes: 2048, free_bytes: 1024 } },
        "en",
        t,
      ),
    ).toContain("Needed: 2 KB. Free: 1 KB.");
    expect(offloadErrorText({ code }, "en", t)).not.toContain("Needed");
    expect(offloadErrorText({ code: "other" }, "en", t)).toBeNull();
    expect(offloadErrorText({ code: "fetch_back_in_progress" }, "en", t)).toBe(
      t(`${O}.back.inProgress`),
    );
    expect(offloadErrorText({ code: "drive_disconnecting" }, "en", t)).toBe(
      t("settings.backupDrive.disconnecting"),
    );
    expect(
      offloadErrorText(
        { code, details: { needed_bytes: -1, free_bytes: 10 } },
        "en",
        t,
      ),
    ).toBe(t(`${O}.back.diskFull`));
  });
});

describe("files that cannot be opened", () => {
  it("has its own sentence for every code", () => {
    const keys = [
      "media_drive_unreachable",
      "media_drive_access",
      "media_lost",
      "media_damaged",
      "media_missing",
      "media_restoring",
      "server_disk_full",
      "locked",
    ].map(mediaErrorKey);
    expect(keys).not.toContain(null);
    expect(new Set(keys).size).toBe(keys.length);
    expect(mediaErrorKey("vault_locked")).toBe(`${O}.file.locked`);
    expect(mediaErrorKey("not_found")).toBeNull();
  });

  it("reads the code from the body of a download", () => {
    expect(
      mediaErrorKeyFromBody('{"error":{"code":"media_lost","message":""}}'),
    ).toBe(`${O}.file.lost`);
    expect(mediaErrorKeyFromBody('{"error":{"code":"other"}}')).toBeNull();
    expect(mediaErrorKeyFromBody("<html>")).toBeNull();
    expect(mediaErrorKeyFromBody("null")).toBeNull();
  });
});
