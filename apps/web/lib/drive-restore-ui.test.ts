import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DriveBackupCardView } from "@/components/drive-backup-card";
import { RestoreBackupChoice } from "@/components/drive-restore-dialog";
import { DriveRestoreProgress } from "@/components/drive-restore-section";
import { api, configureApi, setApiToken } from "@/lib/api";
import {
  shouldShowRestoreCard,
  type RestoreBackup,
  type RestoreStatus,
} from "@/lib/drive-restore";
import type { Locale } from "@/lib/i18n";
import { I18nProvider } from "@/lib/i18n/provider";

const RESTORE: RestoreStatus = {
  id: "r1",
  active: true,
  state: "running",
  phase: "files",
  reason: null,
  retry_at: null,
  backup_id: "b1",
  backup_created_at: "2026-12-28T18:00:00Z",
  messages_restored_at: "2026-12-29T10:01:00Z",
  finished_at: null,
  download: { done_bytes: 10, total_bytes: 10 },
  chats: 42,
  messages: 15000,
  files: {
    total: 900,
    done: 120,
    pending: 778,
    failed: 2,
    missing: 1,
    damaged: 1,
    total_bytes: 1000,
    done_bytes: 250,
    never_backed_up: 3,
  },
  previous_copy_until: null,
};

function render(element: ReactElement, initialLocale: Locale = "cs"): string {
  return renderToStaticMarkup(
    createElement(I18nProvider, { initialLocale, children: element }),
  ).replace(/\u00a0/g, " ");
}

function progress(patch: Partial<RestoreStatus> = {}): string {
  return render(
    createElement(DriveRestoreProgress, {
      restore: { ...RESTORE, ...patch },
      busy: false,
      connectBusy: false,
      onStop: vi.fn(),
      onRetry: vi.fn(),
      onReconnect: vi.fn(),
    }),
  );
}

function backup(patch: Partial<RestoreBackup>): RestoreBackup {
  return {
    id: "b1",
    created_at: "2026-12-28T18:00:00Z",
    size: 1024 * 1024,
    username: "alice",
    made_by_current_vault: false,
    problem: null,
    vault: null,
    ...patch,
  };
}

function choice(backups: RestoreBackup[]): string {
  return render(
    createElement(RestoreBackupChoice, {
      backups,
      selectedId: "b1",
      onSelect: vi.fn(),
    }),
  );
}

afterEach(() => {
  configureApi({ getToken: () => null, onUnauthorized: null, onLocked: null });
  setApiToken(null);
  vi.unstubAllGlobals();
});

describe("restore UI", () => {
  it("shows both phases, numbers and a stop button", () => {
    const html = progress();
    expect(html).toContain("Obnovené zprávy: 15 000");
    expect(html).toContain("Soubory: 120 z 900");
    expect(html).toContain('aria-valuenow="25"');
    expect(html).toContain("Chybí na Google Drive: 1");
    expect(html).toContain("Zastavit</button>");
  });

  it("cannot be stopped while the messages are swapped", () => {
    const html = progress({ phase: "switching", messages_restored_at: null });
    expect(html).toContain("Zprávy se vracejí na místo");
    expect(html).not.toContain("Zastavit");
  });

  it("explains an early failure and that nothing changed", () => {
    const html = progress({
      active: false,
      state: "failed",
      phase: "checking",
      reason: "backup_gone",
      messages_restored_at: null,
    });
    expect(html).toContain("už na vašem Google Drive není");
    expect(html).toContain("nic nezměnilo");
    expect(html).not.toContain("progressbar");
  });

  it("offers one way on from a stop and from a lost connection", () => {
    expect(progress({ active: false, state: "cancelled" })).toContain(
      "Pokračovat</button>",
    );
    expect(
      progress({ state: "blocked", reason: "drive_not_connected" }),
    ).toContain("Znovu připojit Google Drive</button>");
  });

  it("marks a backup of another username and disables it", () => {
    const html = choice([
      backup({ id: "b1" }),
      backup({ id: "b2", username: "bob", problem: "other_username" }),
    ]);
    expect(html).toContain("patří uživateli bob");
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    expect(html).toContain("1 MB");
  });

  it("explains an empty list, also for another server", () => {
    const html = choice([]);
    expect(html).toContain("nevidíme žádnou zálohu");
    expect(html).toContain("jiného ppipac serveru");
  });

  it("offers a restore in the chat list of an empty account only", () => {
    const html = render(
      createElement(DriveBackupCardView, {
        kind: "restore",
        busy: false,
        onConnect: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
    expect(html).toContain("Obnovit ze zálohy</button>");
    const context = {
      empty: true,
      supported: true,
      active: false,
      dismissedThisSession: false,
    };
    const status = { configured: true };
    expect(shouldShowRestoreCard(status, context)).toBe(true);
    expect(shouldShowRestoreCard(status, { ...context, empty: false })).toBe(
      false,
    );
    expect(shouldShowRestoreCard(status, { ...context, supported: false })).toBe(
      false,
    );
  });
});

describe("restore API", () => {
  function answer(body: unknown, status = 200) {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    setApiToken("token");
    return fetchMock;
  }

  it("reads the status and rejects nonsense", async () => {
    answer({ restore: RESTORE });
    await expect(api.driveRestoreStatus()).resolves.toMatchObject({ id: "r1" });
    answer({ restore: null });
    await expect(api.driveRestoreStatus()).resolves.toBeNull();
    answer({ ok: true });
    await expect(api.driveRestoreStatus()).rejects.toMatchObject({
      code: "invalid_response",
    });
  });

  it("sends the key and never a password or PIN", async () => {
    const fetchMock = answer({ restore: RESTORE }, 202);
    const vault = {
      version: 1,
      mode: "encrypted",
      kdf: { algo: "argon2id", salt_b64: "", m_cost: 8, t_cost: 1, p_cost: 1 },
      wrapped_dek_b64: "a",
      verifier_b64: "b",
    } as const;
    await api.driveRestoreStart({
      backup_id: "b1",
      dek_b64: "a2V5",
      vault,
      replace_existing: true,
    });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toContain("/backup/drive/restore/start");
    expect(JSON.parse(String(init?.body))).toEqual({
      backup_id: "b1",
      dek_b64: "a2V5",
      vault,
      replace_existing: true,
    });
  });

  it("keeps the server's code when the account is not empty", async () => {
    answer(
      { error: { code: "account_not_empty", message: "", details: {} } },
      409,
    );
    await expect(api.driveRestoreAction("retry")).rejects.toMatchObject({
      code: "account_not_empty",
      status: 409,
    });
  });
});
