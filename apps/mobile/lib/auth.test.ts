/**
 * Sign-in has to authorize the server unlock with the token it just received.
 *
 * `AuthProvider` is a React component, and this repo has no renderer in its
 * test setup, so the provider is rendered once with `react-dom/server` and the
 * captured context value is driven from the outside. Effects never run in SSR,
 * which also keeps `restore()` out of the way. The api module is mocked so the
 * call order is observable.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

import { api } from "./api";
import { disableSms } from "./sms";

const cacheMocks = vi.hoisted(() => ({
  clearLinkPreviewCaches: vi.fn(),
  purgeMediaCache: vi.fn(async () => undefined),
  resetCustomEmojiPaletteForAccountChange: vi.fn(),
  clearPendingNotifications: vi.fn(async () => undefined),
  clearNativeAllNotifications: vi.fn(() => true),
}));

const state = vi.hoisted(() => ({
  events: [] as string[],
  offline: false,
  unlockFails: false,
  unlockNetworkFails: false,
  vaultOpenFails: false,
  kekSource: "password" as "password" | "pin" | null,
  loginVault: { version: 1, mode: "encrypted" } as {
    version: number;
    mode: string;
  } | null,
  loginUserMode: "encrypted" as "encrypted" | "plain" | "unknown",
  loginError: null as unknown,
  registerUserMode: "encrypted" as "encrypted" | "plain" | "unknown",
  registerBody: null as Record<string, unknown> | null,
  storedSession: null as Record<string, unknown> | null,
  token: null as string | null,
  written: [] as unknown[],
  holdForget: false,
  releaseForget: null as null | (() => void),
}));

vi.mock("./api", () => ({
  api: {
    login: vi.fn(async () => {
      state.events.push("login");
      if (state.loginError) throw state.loginError;
      return {
        token: "tok-fresh",
        user: {
          id: "u1",
          username: "alice",
          storage_mode: state.loginUserMode,
        },
        vault: state.loginVault,
      };
    }),
    register: vi.fn(async (body: Record<string, unknown>) => {
      state.events.push("register");
      state.registerBody = body;
      return {
        token: "tok-new",
        user: {
          id: "u2",
          username: body.username,
          storage_mode: state.registerUserMode,
        },
      };
    }),
    unlock: vi.fn(async () => {
      state.events.push("unlock");
      if (state.unlockNetworkFails) {
        throw Object.assign(new Error("no route"), {
          status: 0,
          code: "network_error",
        });
      }
      if (state.unlockFails) {
        throw Object.assign(new Error("the server said no"), {
          status: 401,
          code: "unauthorized",
        });
      }
      return { unlocked: true };
    }),
    replaceVault: vi.fn(),
    session: vi.fn(),
    lock: vi.fn(async () => {
      state.events.push("lock");
    }),
    logout: vi.fn(),
  },
  setApiToken: vi.fn((token: string | null) => {
    state.events.push(`token:${token ?? "null"}`);
    state.token = token;
  }),
  setApiBaseUrl: vi.fn(),
  setApiStatusHandlers: vi.fn(),
  getConnectivity: vi.fn(() => ({
    state: state.offline ? "offline" : "online",
    lastContactAt: null,
  })),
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
  disableQuickBio: vi.fn(),
  disableQuickDevice: vi.fn(),
  disableQuickPin: vi.fn(),
  enableQuickBio: vi.fn(),
  enableQuickDevice: vi.fn(),
  enableQuickPin: vi.fn(),
  forgetQuickDevice: vi.fn(() => {
    if (!state.holdForget) return Promise.resolve();
    return new Promise<void>((resolve) => {
      state.releaseForget = resolve;
    });
  }),
  openQuickBio: vi.fn(),
  openQuickDevice: vi.fn(),
  openQuickPin: vi.fn(),
  readQuickUnlockState: vi.fn(async () => ({
    pin: false,
    bio: false,
    auto: false,
    device: false,
    attemptsLeft: 5,
  })),
  rememberQuickDevice: vi.fn(async () => undefined),
  wipeQuickUnlock: vi.fn(async () => undefined),
}));

vi.mock("./query", () => ({
  clearQueryCache: vi.fn(),
  purgeMessageCache: vi.fn(),
}));

vi.mock("./link-preview-client", () => ({
  clearLinkPreviewCaches: cacheMocks.clearLinkPreviewCaches,
}));

vi.mock("./media", () => ({
  purgeMediaCache: cacheMocks.purgeMediaCache,
}));

vi.mock("./custom-emoji-palette-store", () => ({
  resetCustomEmojiPaletteForAccountChange:
    cacheMocks.resetCustomEmojiPaletteForAccountChange,
}));

vi.mock("./notification-pending", () => ({
  clearPendingNotifications: cacheMocks.clearPendingNotifications,
}));

vi.mock("./reply-confirmation", () => ({
  clearNativeAllNotifications: cacheMocks.clearNativeAllNotifications,
}));

vi.mock("./settings", () => ({
  clearSession: vi.fn(),
  loadServerUrl: vi.fn(async () => "http://server.test"),
  readSession: vi.fn(async () => state.storedSession),
  saveServerUrl: vi.fn(),
  writeSession: vi.fn(async (session: unknown) => {
    state.written.push(session);
  }),
}));

vi.mock("@ppipac/client-core", () => {
  class VaultUnlockError extends Error {
    readonly code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
    }
  }
  return {
    VaultUnlockError,
    isApiError: (error: unknown) =>
      Boolean(error && typeof error === "object" && "status" in error),
    bytesToBase64: (bytes: Uint8Array) => Buffer.from(bytes).toString("base64"),
    createVault: vi.fn(async () => ({
      vault: {
        version: 1,
        mode: "encrypted",
        kdf: {
          algo: "argon2id",
          kek_source: "password",
          salt_b64: "c2FsdA==",
          m_cost: 1,
          t_cost: 1,
          p_cost: 1,
        },
        wrapped_dek_b64: "d3JhcA==",
        verifier_b64: "dmVy",
      },
      dek: new Uint8Array(32),
    })),
    kdfNeedsRefresh: () => false,
    pinMeetsMinimum: () => true,
    rewrapVault: vi.fn(),
    unlockVault: vi.fn(async () => {
      state.events.push("open_vault");
      if (state.vaultOpenFails) throw new VaultUnlockError("wrong_pin");
      return new Uint8Array(32);
    }),
    vaultKekSource: () => state.kekSource,
    zeroize: (bytes: Uint8Array | null) => {
      bytes?.fill(0);
    },
  };
});

import { createVault } from "@ppipac/client-core";
import { AuthProvider, useAuth } from "./auth";
import { clearSession } from "./settings";
import { isSignInError } from "./sign-in";
import { BIO_PROMPT_TIMEOUT_MS } from "./startup";

/** Render the provider once and hand back the context value it produced. */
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

beforeEach(() => {
  state.events.length = 0;
  state.offline = false;
  state.unlockFails = false;
  state.unlockNetworkFails = false;
  state.vaultOpenFails = false;
  state.kekSource = "password";
  state.loginVault = { version: 1, mode: "encrypted" };
  state.loginUserMode = "encrypted";
  state.loginError = null;
  state.registerUserMode = "encrypted";
  state.registerBody = null;
  state.storedSession = null;
  state.token = null;
  state.written.length = 0;
  state.holdForget = false;
  state.releaseForget = null;
  vi.mocked(createVault).mockClear();
  vi.mocked(clearSession).mockClear();
  vi.mocked(api.session).mockClear();
  vi.mocked(api.unlock).mockClear();
  vi.mocked(api.login).mockClear();
  vi.mocked(api.register).mockClear();
  cacheMocks.clearLinkPreviewCaches.mockClear();
  cacheMocks.purgeMediaCache.mockClear();
  cacheMocks.resetCustomEmojiPaletteForAccountChange.mockClear();
  cacheMocks.clearPendingNotifications.mockClear();
  cacheMocks.clearNativeAllNotifications.mockClear();
  vi.mocked(api.logout).mockClear();
  vi.mocked(disableSms).mockClear();
});

describe("signIn on a fresh device", () => {
  it("sets the login token before asking the server to unlock", async () => {
    const auth = captureAuth();

    await auth.signIn("alice", "correct horse");

    const tokenAt = state.events.indexOf("token:tok-fresh");
    const unlockAt = state.events.indexOf("unlock");
    expect(tokenAt).toBeGreaterThanOrEqual(0);
    expect(unlockAt).toBeGreaterThanOrEqual(0);
    expect(tokenAt).toBeLessThan(unlockAt);
  });

  it("keeps the session locked and the token when the unlock fails", async () => {
    const auth = captureAuth();
    state.unlockFails = true;

    const error = await auth
      .signIn("alice", "correct horse")
      .catch((cause: unknown) => cause);

    // The login itself was valid: the failure is reported, not swallowed.
    expect(isSignInError(error)).toBe(true);
    // The token is kept and the session is adopted, so the unlock screen can
    // retry - the same state restore() leaves a stored-but-locked session in.
    expect(state.events).not.toContain("token:null");
    expect(state.written).toHaveLength(1);
    expect(state.written[0]).toMatchObject({ token: "tok-fresh" });

    state.unlockFails = false;
    await auth.unlock("correct horse");
    expect(state.events.filter((event) => event === "unlock")).toHaveLength(2);
  });

  it("clears the fresh token when the password cannot open the vault", async () => {
    const auth = captureAuth();
    state.vaultOpenFails = true;

    const error = await auth
      .signIn("alice", "wrong password")
      .catch((cause: unknown) => cause);

    expect(isSignInError(error)).toBe(true);
    expect(state.events).toContain("token:null");
    // Nothing was adopted and the server was never asked to unlock.
    expect(state.written).toHaveLength(0);
    expect(state.events).not.toContain("unlock");
  });

  it("clears the fresh token when an encrypted account has no vault", async () => {
    const auth = captureAuth();
    state.loginVault = null;

    const error = await auth
      .signIn("alice", "correct horse")
      .catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("no vault");
    expect(state.events).toContain("token:null");
    expect(state.written).toHaveLength(0);
    expect(state.events).not.toContain("unlock");
  });

  it("adopts a PIN-wrapped vault as locked and leaves the unlock to its screen", async () => {
    const auth = captureAuth();
    state.kekSource = "pin";

    await auth.signIn("alice", "account password");

    // The account password cannot open a PIN-wrapped vault: no local open, no
    // server unlock, no token dropped - just a stored locked session.
    expect(state.events).not.toContain("open_vault");
    expect(state.events).not.toContain("unlock");
    expect(state.events).not.toContain("token:null");
    expect(state.written).toHaveLength(1);
    expect(state.written[0]).toMatchObject({ token: "tok-fresh" });
  });
});

describe("notification teardown", () => {
  it("does not wipe persisted notifications on a fresh sign-in", async () => {
    const auth = captureAuth();
    await auth.signIn("alice", "correct horse");
    expect(cacheMocks.clearNativeAllNotifications).not.toHaveBeenCalled();
    expect(cacheMocks.clearPendingNotifications).not.toHaveBeenCalled();
  });
});

describe("offline unlock", () => {
  it("keeps the locally opened vault when the server cannot be reached", async () => {
    const auth = captureAuth();
    await auth.signIn("alice", "correct horse");
    state.events.length = 0;
    state.unlockNetworkFails = true;

    await expect(auth.unlock("correct horse")).resolves.toBeUndefined();

    expect(state.events).toContain("open_vault");
    expect(state.events).toContain("unlock");
    expect(state.events).not.toContain("token:null");
  });

  it("unlocks locally without a doomed server call when already known offline", async () => {
    const auth = captureAuth();
    await auth.signIn("alice", "correct horse");
    state.events.length = 0;
    state.offline = true;

    await expect(auth.unlock("correct horse")).resolves.toBeUndefined();

    expect(state.events).toContain("open_vault");
    expect(state.events).not.toContain("unlock");
    expect(state.events).not.toContain("token:null");
  });

  it("unlocks a quick PIN offline locally", async () => {
    const auth = captureAuth();
    await auth.signIn("alice", "correct horse");
    state.events.length = 0;
    state.offline = true;
    const { openQuickPin } = await import("./quick-unlock");
    vi.mocked(openQuickPin).mockResolvedValueOnce(new Uint8Array(32));

    await expect(auth.unlockWithQuickPin("1234")).resolves.toBeUndefined();

    expect(state.events).not.toContain("unlock");
    expect(state.events).not.toContain("token:null");
  });

  it("unlocks with biometrics offline locally", async () => {
    const auth = captureAuth();
    await auth.signIn("alice", "correct horse");
    state.events.length = 0;
    state.offline = true;
    const { openQuickBio } = await import("./quick-unlock");
    vi.mocked(openQuickBio).mockResolvedValueOnce(new Uint8Array(32));

    await expect(auth.unlockWithQuickBio()).resolves.toBeUndefined();

    expect(state.events).not.toContain("unlock");
    expect(state.events).not.toContain("token:null");
  });
});

describe("lock racing an unlock", () => {
  it("does not apply a lock that started before a fresh unlock", async () => {
    const auth = captureAuth();
    await auth.signIn("alice", "correct horse");
    state.events.length = 0;

    // The lock gets stuck in the keystore (forgetQuickDevice) ...
    state.holdForget = true;
    const locking = auth.lock();

    // ... while the user unlocks again, which owns the state from now on.
    await auth.unlock("correct horse");

    state.holdForget = false;
    state.releaseForget?.();
    await locking;

    // The stale lock neither refreshed over the new key nor locked the server.
    expect(state.events).not.toContain("lock");
  });
});

describe("biometric prompt timeout", () => {
  it("rejects with a retryable timeout when the native prompt never settles", async () => {
    const auth = captureAuth();
    await auth.signIn("alice", "correct horse");
    const { openQuickBio } = await import("./quick-unlock");
    vi.mocked(openQuickBio).mockImplementationOnce(
      () => new Promise<Uint8Array>(() => {}),
    );

    vi.useFakeTimers();
    try {
      const pending = auth.unlockWithQuickBio().catch((cause: unknown) => cause);
      await vi.advanceTimersByTimeAsync(BIO_PROMPT_TIMEOUT_MS);
      await expect(pending).resolves.toMatchObject({ code: "timeout" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("session teardown caches", () => {
  it("clears link previews, cached media and the local emoji palette on logout", async () => {
    const auth = captureAuth();
    await auth.signIn("alice", "correct horse");
    cacheMocks.clearLinkPreviewCaches.mockClear();
    cacheMocks.purgeMediaCache.mockClear();
    cacheMocks.resetCustomEmojiPaletteForAccountChange.mockClear();

    await auth.logout();

    expect(cacheMocks.clearLinkPreviewCaches).toHaveBeenCalled();
    expect(cacheMocks.purgeMediaCache).toHaveBeenCalled();
    expect(
      cacheMocks.resetCustomEmojiPaletteForAccountChange,
    ).toHaveBeenCalled();
    expect(cacheMocks.clearNativeAllNotifications).toHaveBeenCalled();
    expect(cacheMocks.clearPendingNotifications).toHaveBeenCalled();
    // The SMS gateway is revoked while the session still exists (before the
    // server logout), so the phone cannot keep sending for a signed-out user.
    expect(disableSms).toHaveBeenCalled();
    expect(vi.mocked(disableSms).mock.invocationCallOrder[0]!).toBeLessThan(
      vi.mocked(api.logout).mock.invocationCallOrder[0]!,
    );
  });

  it("clears link previews, cached media and the local emoji palette when the server changes", async () => {
    const auth = captureAuth();
    await auth.signIn("alice", "correct horse");
    cacheMocks.clearLinkPreviewCaches.mockClear();
    cacheMocks.purgeMediaCache.mockClear();
    cacheMocks.resetCustomEmojiPaletteForAccountChange.mockClear();

    await auth.changeServer("http://other.test");

    expect(cacheMocks.clearLinkPreviewCaches).toHaveBeenCalled();
    expect(cacheMocks.purgeMediaCache).toHaveBeenCalled();
    expect(
      cacheMocks.resetCustomEmojiPaletteForAccountChange,
    ).toHaveBeenCalled();
    expect(cacheMocks.clearNativeAllNotifications).toHaveBeenCalled();
    expect(cacheMocks.clearPendingNotifications).toHaveBeenCalled();
  });
});

describe("encrypted-only account creation", () => {
  it("always creates and sends an encrypted vault", async () => {
    const auth = captureAuth();

    await auth.registerAccount({ username: "bob", password: "correct horse" });

    expect(state.registerBody).toMatchObject({
      username: "bob",
      password: "correct horse",
      storage_mode: "encrypted",
    });
    expect(state.registerBody?.vault).toMatchObject({ mode: "encrypted" });
    expect(vi.mocked(createVault)).toHaveBeenCalledWith(
      "bob",
      "correct horse",
      undefined,
      "password",
    );
    expect(state.events).toContain("unlock");
    expect(state.events).not.toContain("token:null");
  });

  it("refuses a server that answers with a legacy plain account", async () => {
    const auth = captureAuth();
    state.registerUserMode = "plain";

    await expect(
      auth.registerAccount({ username: "bob", password: "correct horse" }),
    ).rejects.toThrow(/old unencrypted storage/i);
    expect(state.written).toHaveLength(0);
  });
});

describe("legacy plain accounts are refused", () => {
  it("rejects a plain login response without adopting the session", async () => {
    const auth = captureAuth();
    state.loginUserMode = "plain";
    state.loginVault = { version: 1, mode: "plain" };

    await expect(
      auth.signIn("alice", "correct horse"),
    ).rejects.toThrow(/old unencrypted storage/i);
    expect(state.events).toContain("token:null");
    expect(state.written).toHaveLength(0);
    expect(state.events).not.toContain("unlock");
  });

  it("maps the server's encrypted_required rejection to friendly copy", async () => {
    const auth = captureAuth();
    state.loginError = Object.assign(new Error("encryption required"), {
      status: 400,
      code: "encrypted_required",
    });

    await expect(
      auth.signIn("alice", "correct horse"),
    ).rejects.toThrow(/old unencrypted storage/i);
    expect(state.written).toHaveLength(0);
  });

  it("refuses a stored plain account without opening or clearing it", async () => {
    state.storedSession = {
      token: "tok-legacy",
      user: { id: "u1", username: "alice", storage_mode: "plain" },
      vault: { version: 1, mode: "plain" },
      serverUrl: "http://server.test",
    };
    const auth = captureAuth();

    await auth.retryRestore();

    expect(api.session).not.toHaveBeenCalled();
    expect(api.unlock).not.toHaveBeenCalled();
    expect(clearSession).not.toHaveBeenCalled();
    expect(state.written).toHaveLength(0);
  });

  it("refuses a stored plain vault without wiping the device", async () => {
    state.storedSession = {
      token: "tok-legacy",
      user: { id: "u1", username: "alice", storage_mode: "encrypted" },
      vault: { version: 1, mode: "plain" },
      serverUrl: "http://server.test",
    };
    const auth = captureAuth();

    await auth.retryRestore();

    expect(api.session).not.toHaveBeenCalled();
    expect(api.unlock).not.toHaveBeenCalled();
    expect(clearSession).not.toHaveBeenCalled();
    expect(state.written).toHaveLength(0);
  });
});
