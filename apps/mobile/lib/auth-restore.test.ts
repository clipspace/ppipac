/**
 * What a restore from Google Drive does to the session on this phone. The
 * provider is rendered once on the server and driven through its context, the
 * same way as in `auth.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

const state = vi.hoisted(() => ({
  session: null as Record<string, unknown> | null,
  seen: null as string | null,
  quickPin: false,
  remembered: [] as number[][],
  /** What the server got, copied: the key is overwritten after sending. */
  sent: [] as Record<string, unknown>[],
  sessionAtStart: null as Record<string, unknown> | null,
  startError: null as unknown,
  restore: null as unknown,
  lockHandler: null as null | (() => void),
}));

vi.mock("./api", () => ({
  api: {
    login: vi.fn(async () => ({
      token: "tok",
      user: { id: "u1", username: "alice", storage_mode: "encrypted" },
      vault: { version: 1, mode: "encrypted", verifier_b64: "before" },
    })),
    unlock: vi.fn(async () => ({ unlocked: true })),
    session: vi.fn(async () => ({ locked: true })),
    lock: vi.fn(async () => undefined),
    logout: vi.fn(async () => undefined),
    driveRestoreStatus: vi.fn(async () => state.restore),
    driveRestoreStart: vi.fn(async (body: Record<string, unknown>) => {
      state.sent.push(body);
      state.sessionAtStart = state.session;
      if (state.startError) throw state.startError;
      return state.restore;
    }),
  },
  setApiToken: vi.fn(),
  setApiBaseUrl: vi.fn(),
  setApiStatusHandlers: vi.fn(),
  getConnectivity: vi.fn(() => ({ state: "online", lastContactAt: null })),
  subscribeConnectivity: vi.fn(() => () => undefined),
  reportNetworkFailure: vi.fn(),
}));

vi.mock("./haptics", () => ({ success: vi.fn(), warn: vi.fn() }));

vi.mock("./offline", () => ({
  isNetworkFailure: (error: unknown) =>
    Boolean(
      error &&
        typeof error === "object" &&
        (error as { code?: string }).code === "network_error",
    ),
  offlineCopy: () => "You're offline.",
  decideUnlockKey: (error?: unknown) =>
    error == null
      ? "unlock"
      : error &&
          typeof error === "object" &&
          (error as { code?: string }).code === "network_error"
        ? "keep"
        : "zeroize",
}));

vi.mock("./push", () => ({ unregisterPushToken: vi.fn() }));

vi.mock("./sms", () => ({
  disableSms: vi.fn(async () => ({ revoked: true })),
}));

vi.mock("./quick-unlock", () => ({
  MAX_PIN_ATTEMPTS: 5,
  QuickUnlockError: class QuickUnlockError extends Error {
    readonly code: string;
    readonly attemptsLeft: number | null;
    constructor(code: string, message: string, attemptsLeft: number | null = null) {
      super(message);
      this.name = "QuickUnlockError";
      this.code = code;
      this.attemptsLeft = attemptsLeft;
    }
  },
  disableQuickBio: vi.fn(async () => undefined),
  disableQuickDevice: vi.fn(),
  disableQuickPin: vi.fn(async () => {
    state.quickPin = false;
  }),
  enableQuickBio: vi.fn(),
  enableQuickDevice: vi.fn(),
  enableQuickPin: vi.fn(),
  forgetQuickDevice: vi.fn(async () => undefined),
  openQuickBio: vi.fn(),
  openQuickDevice: vi.fn(),
  openQuickPin: vi.fn(),
  readQuickUnlockState: vi.fn(async () => ({
    pin: state.quickPin,
    bio: false,
    auto: false,
    device: false,
    attemptsLeft: 5,
  })),
  rememberQuickDevice: vi.fn(async (dek: Uint8Array) => {
    state.remembered.push(Array.from(dek));
  }),
  wipeQuickUnlock: vi.fn(async () => undefined),
}));

vi.mock("./link-preview-client", () => ({
  clearLinkPreviewCaches: vi.fn(),
}));

vi.mock("./media", () => ({
  purgeMediaCache: vi.fn(async () => undefined),
}));

vi.mock("./custom-emoji-palette-store", () => ({
  resetCustomEmojiPaletteForAccountChange: vi.fn(),
}));

vi.mock("./notification-pending", () => ({
  clearPendingNotifications: vi.fn(async () => undefined),
}));

vi.mock("./reply-confirmation", () => ({
  clearNativeAllNotifications: vi.fn(() => true),
}));

vi.mock("./query", () => ({
  clearQueryCache: vi.fn(),
  purgeMessageCache: vi.fn(),
}));

vi.mock("./settings", () => ({
  clearSession: vi.fn(async () => {
    state.session = null;
  }),
  loadServerUrl: vi.fn(async () => "http://server.test"),
  readSession: vi.fn(async () => null),
  saveServerUrl: vi.fn(),
  writeSession: vi.fn(async (session: Record<string, unknown>) => {
    state.session = session;
  }),
  readSeenRestore: vi.fn(async () => state.seen),
  writeSeenRestore: vi.fn(async (_user: string, id: string) => {
    state.seen = id;
  }),
}));

vi.mock("@ppipac/client-core", () => ({
  VaultUnlockError: class VaultUnlockError extends Error {},
  isApiError: (error: unknown) =>
    Boolean(error && typeof error === "object" && "status" in error),
  bytesToBase64: (bytes: Uint8Array) => Buffer.from(bytes).toString("base64"),
  createVault: vi.fn(),
  kdfNeedsRefresh: () => false,
  pinMeetsMinimum: () => true,
  rewrapVault: vi.fn(),
  unlockVault: vi.fn(async () => new Uint8Array(32).fill(1)),
  vaultKekSource: () => "password",
  zeroize: (...keys: (Uint8Array | null | undefined)[]) => {
    for (const key of keys) key?.fill(0);
  },
}));

import { registerAccountReset } from "./account-reset";
import { api } from "./api";
import { AuthProvider, useAuth } from "./auth";
import type { RestoreStatus } from "./drive-restore";
import type { RestoreKey } from "./restore-key";

const accountReset = vi.fn(async (_userId: string) => undefined);

function captureAuth(): ReturnType<typeof useAuth> {
  let captured: ReturnType<typeof useAuth> | undefined;
  function Probe() {
    captured = useAuth();
    return null;
  }
  renderToString(
    createElement(AuthProvider, { children: createElement(Probe) }),
  );
  if (!captured) throw new Error("AuthProvider did not render");
  return captured;
}

function restore(patch: Partial<RestoreStatus> = {}): RestoreStatus {
  return {
    id: "r1",
    backup_id: "b1",
    active: true,
    messages_restored_at: null,
    ...patch,
  } as RestoreStatus;
}

const RESTORED_VAULT = {
  version: 1,
  mode: "encrypted",
  verifier_b64: "after",
};

function key(): RestoreKey {
  return {
    dek: new Uint8Array(32).fill(7),
    vault: RESTORED_VAULT,
  } as unknown as RestoreKey;
}

async function signedIn() {
  const auth = captureAuth();
  await auth.signIn("alice", "correct horse");
  state.remembered.length = 0;
  return auth;
}

const start = (auth: ReturnType<typeof useAuth>, restoreKey = key()) =>
  auth.startRestore({
    backupId: "b1",
    key: restoreKey,
    replaceExisting: false,
    previousId: null,
  });

beforeEach(() => {
  state.session = null;
  state.seen = null;
  state.quickPin = false;
  state.remembered.length = 0;
  state.sent.length = 0;
  state.sessionAtStart = null;
  state.startError = null;
  state.restore = restore();
  accountReset.mockClear();
  registerAccountReset(accountReset);
  vi.mocked(api.session).mockClear();
});

describe("starting a restore", () => {
  it("remembers the wrapped vault before the server hears of it", async () => {
    const auth = await signedIn();
    const restoreKey = key();
    await start(auth, restoreKey);

    expect(state.sessionAtStart).toMatchObject({
      vault: { verifier_b64: "before" },
      pendingRestore: { backup_id: "b1", restore_id: null },
    });
    expect(state.session).toMatchObject({
      pendingRestore: { restore_id: "r1", vault: { verifier_b64: "after" } },
    });
    expect(state.sent[0]!.dek_b64).toBe(Buffer.alloc(32, 7).toString("base64"));
    // The key goes to the server, never into storage, and is overwritten.
    expect(JSON.stringify(state.session)).not.toContain(state.sent[0]!.dek_b64);
    expect(restoreKey.dek.every((byte) => byte === 0)).toBe(true);
  });

  it("forgets it when the server refuses", async () => {
    const auth = await signedIn();
    state.startError = Object.assign(new Error("no"), {
      status: 409,
      code: "account_not_empty",
    });
    await expect(start(auth)).rejects.toBe(state.startError);
    expect(state.session).not.toHaveProperty("pendingRestore");
  });

  it("keeps it when nobody knows whether the server got it", async () => {
    const auth = await signedIn();
    state.startError = Object.assign(new Error("lost"), { status: 0 });
    await expect(start(auth)).rejects.toBe(state.startError);
    expect(state.session).toHaveProperty("pendingRestore");

    // It did: the next status names a restore of the same backup.
    await auth.settleWithRestore(
      restore({ messages_restored_at: "2026-12-29T08:00:00Z" }),
    );
    expect(state.session).toMatchObject({ vault: { verifier_b64: "after" } });
  });
});

describe("settling with the server's restore", () => {
  it("changes nothing until the messages are there", async () => {
    const auth = await signedIn();
    await start(auth);
    await auth.settleWithRestore(restore());
    expect(state.session).toMatchObject({ vault: { verifier_b64: "before" } });
    expect(accountReset).not.toHaveBeenCalled();
  });

  it("takes over the new key and drops the old data once", async () => {
    const auth = await signedIn();
    state.quickPin = true;
    await start(auth);
    const done = restore({ messages_restored_at: "2026-12-29T08:00:00Z" });
    await Promise.all([
      auth.settleWithRestore(done),
      auth.settleWithRestore(done),
    ]);

    expect(state.session).toMatchObject({ vault: { verifier_b64: "after" } });
    expect(state.session).not.toHaveProperty("pendingRestore");
    expect(state.seen).toBe("r1");
    expect(accountReset).toHaveBeenCalledTimes(1);
    expect(accountReset).toHaveBeenCalledWith("u1");
    // The quick PIN sealed the old key.
    expect(state.quickPin).toBe(false);
    expect(state.remembered).toEqual([Array(32).fill(7)]);
  });

  it("keeps the old key when the restore ended without a change", async () => {
    const auth = await signedIn();
    await start(auth);
    await auth.settleWithRestore(restore({ active: false }));
    expect(state.session).toMatchObject({ vault: { verifier_b64: "before" } });
    expect(state.session).not.toHaveProperty("pendingRestore");
    expect(accountReset).not.toHaveBeenCalled();
  });

  it("drops the old data after a restore made on another device", async () => {
    const auth = await signedIn();
    await auth.settleWithRestore(
      restore({ id: "r9", messages_restored_at: "2026-12-29T08:00:00Z" }),
    );
    expect(accountReset).toHaveBeenCalledTimes(1);
    expect(state.session).toMatchObject({ vault: { verifier_b64: "before" } });
    expect(state.seen).toBe("r9");
  });

  it("checks a lock it ignored while the data was swapped", async () => {
    const auth = await signedIn();
    await start(auth);
    auth.lockFromServer();
    expect(api.session).not.toHaveBeenCalled();
    await auth.settleWithRestore(
      restore({ messages_restored_at: "2026-12-29T08:00:00Z" }),
    );
    expect(api.session).toHaveBeenCalledTimes(1);
  });
});

describe("unlocking while a restore is on its way", () => {
  it("uses the restored vault when the messages arrived meanwhile", async () => {
    const auth = await signedIn();
    await start(auth);
    await auth.lock();
    state.restore = restore({ messages_restored_at: "2026-12-29T08:00:00Z" });
    await auth.unlock("correct horse");

    const { unlockVault } = await import("@ppipac/client-core");
    expect(vi.mocked(unlockVault).mock.lastCall?.[0]).toMatchObject({
      verifier_b64: "after",
    });
  });
});
