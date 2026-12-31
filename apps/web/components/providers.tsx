"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  AuthResponse,
  RegisterRequest,
  SetupRequest,
  StorageMode,
  User,
  UserUpdatedEvent,
  Vault,
} from "@ppipac/contracts";

import {
  ApiError,
  api,
  configureApi,
  isApiError,
  setApiToken,
} from "@/lib/api";
import { applyUserUpdate } from "@/lib/display-name";
import { clearDraftAttachments } from "@/lib/draft-attachments";
import { wipeOutbox } from "@/lib/outbox-store";
import { releaseOutbox } from "@/lib/outbox-upload";
import {
  bytesToBase64,
  createVault,
  changeVaultSecret,
  decideUnlockKey,
  unlockVault,
  vaultKekSource,
  VaultUnlockError,
  zeroize,
  type CreatedVault,
  type UnlockKeyDecision,
} from "@/lib/crypto";
import { normalizePublicUrl, parseMaxUsers } from "@/lib/instance";
import {
  clearStoredSession,
  markServerCheckPending,
  readServerCheckPending,
  readStoredSession,
  writeStoredSession,
  type StoredSession,
} from "@/lib/storage";
import { serverCheckLock } from "@/lib/outbox-lock";
import { purgeChatCache } from "@/lib/message-store";
import { translate, useI18n, type TranslationKey } from "@/lib/i18n";
import {
  settleRestore,
  type PendingRestore,
  type RestoreStatus,
} from "@/lib/drive-restore";
import type { RestoreKey } from "@/lib/restore-key";
import {
  forgetAccountData,
  readPendingRestore,
  readSeenRestore,
  writePendingRestore,
  writeSeenRestore,
} from "@/lib/restore-store";
import { resetPreferencesCache } from "@/lib/use-preferences";
import { DriveRestoreProvider } from "@/components/drive-restore-provider";
import { ToastProvider, useToast } from "@/components/ui/toast";
import { InstanceProvider } from "@/components/instance-provider";
import { NotificationSoundPrimer } from "@/components/notification-sound-primer";
import { RealtimeProvider } from "@/components/realtime-provider";
import { ConnectionsProvider } from "@/components/connections-provider";

export type AuthStatus = "loading" | "signedOut" | "locked" | "unlocked";

interface AuthState {
  status: AuthStatus;
  user: User | null;
  token: string | null;
  vault: Vault | null;
  locked: boolean;
}

interface RegisterInput {
  username: string;
  password: string;
  mode: StorageMode;
  pin?: string;
}

interface SetupInput {
  publicUrl: string;
  maxUsers: number;
  username: string;
  password: string;
  mode: StorageMode;
  pin?: string;
}

interface LoginResult {
  locked: boolean;
}

export interface RestoreStart {
  backupId: string;
  /** From `prepareRestoreKey`; its key is overwritten once it was sent. */
  key: RestoreKey;
  replaceExisting: boolean;
  /** The last restore known before this one. */
  previousId: string | null;
}

interface AuthContextValue extends AuthState {
  storageMode: StorageMode | null;
  /** `password` when the vault is wrapped with the account password. */
  kekSource: "pin" | "password" | null;
  register: (input: RegisterInput) => Promise<LoginResult>;
  setup: (input: SetupInput) => Promise<LoginResult>;
  login: (username: string, password: string) => Promise<LoginResult>;
  unlock: (pin: string) => Promise<void>;
  /** Change the account password or, for vaults that have one, the vault PIN. */
  changeSecret: (
    kind: "password" | "pin",
    current: string,
    next: string,
  ) => Promise<void>;
  /** Send a restore from Google Drive and remember what it will change. */
  startRestore: (input: RestoreStart) => Promise<RestoreStatus | null>;
  /**
   * Bring this tab in line with the server's last restore. Returns true when
   * the messages of a restore started here have just arrived.
   */
  settleWithRestore: (restore: RestoreStatus | null) => boolean;
  /** A restore started here has not reached the messages yet. */
  restorePending: boolean;
  /** Grows when the account's data was replaced; everything remounts. */
  dataEpoch: number;
  lock: () => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  /** Used by the WebSocket provider and guards. */
  invalidateSession: () => void;
  serverLocked: () => void;
  serverUnlocked: () => void;
  userUpdated: (data: UserUpdatedEvent["data"]) => void;
  /** `null` clears the name. Rejects with the server's error. */
  updateDisplayName: (displayName: string | null) => Promise<User>;
  /**
   * The live DEK for the encrypted offline chat cache. Null while locked or
   * when the account is plain; callers must never persist the key itself.
   */
  getDek: () => Uint8Array | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const SIGNED_OUT: AuthState = {
  status: "signedOut",
  user: null,
  token: null,
  vault: null,
  locked: false,
};

/** Best-effort auth endpoints must never hold local lock/logout hostage. */
const AUTH_NETWORK_TIMEOUT_MS = 5_000;

function browserIsOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * The server-unreachable restore path only has the tab's stored session.
 * Older sessions may predate the cached `user` snapshot; rebuild the minimum
 * needed from the stable username and stored vault so an unreachable server
 * never strands someone on a login form. Missing encrypted vaults are gated
 * by the caller instead.
 */
function shouldKeepUnlockKey(error: unknown): boolean {
  if (decideUnlockKey(error) === "keep") return true;
  // A 429 is a temporary unlock-attempt cap, not proof the key is wrong.
  return isApiError(error) && error.status === 429;
}

function storedFallbackUser(stored: StoredSession): User | null {
  if (stored.user) return stored.user;
  if (!stored.username) return null;
  if (stored.vault?.mode !== "encrypted" && stored.vault?.mode !== "plain") {
    return null;
  }
  return {
    id: stored.username,
    username: stored.username,
    storage_mode: stored.vault.mode,
    created_at: new Date(0).toISOString(),
  };
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ToastProvider>
      <InstanceProvider>
        <AuthProvider>
          <DriveRestoreProvider>
            <RealtimeProvider>
              <ConnectionsProvider>
                <NotificationSoundPrimer />
                {children}
              </ConnectionsProvider>
            </RealtimeProvider>
          </DriveRestoreProvider>
        </AuthProvider>
      </InstanceProvider>
    </ToastProvider>
  );
}

async function prepareVault(
  username: string,
  mode: StorageMode,
  password: string,
  pin?: string,
): Promise<{ vault: Vault; created: CreatedVault | null }> {
  if (mode !== "encrypted") {
    return { vault: { version: 1, mode: "plain" }, created: null };
  }
  // The account password is the default vault secret; a separate PIN stays
  // available for callers that still pass one.
  const created = pin
    ? await createVault(username, pin, undefined, "pin")
    : await createVault(username, password, undefined, "password");
  return { vault: created.vault, created };
}

function AuthProvider({ children }: { children: React.ReactNode }) {
  const { pushToast } = useToast();
  const { t } = useI18n();
  const [state, setState] = useState<AuthState>({
    status: "loading",
    user: null,
    token: null,
    vault: null,
    locked: false,
  });

  const stateRef = useRef<AuthState>(state);
  const tokenRef = useRef<string | null>(null);
  const dekRef = useRef<Uint8Array | null>(null);
  const lastUnauthorizedRef = useRef(0);
  const lastLockNoticeRef = useRef(0);
  const pendingRestoreRef = useRef<PendingRestore | null>(null);
  const restoreStartingRef = useRef(false);
  /** A lock was ignored during a restore and has to be checked afterwards. */
  const ignoredLockRef = useRef(false);
  const [restorePending, setRestorePending] = useState(false);
  const [dataEpoch, setDataEpoch] = useState(0);
  const [serverCheckPending, setServerCheckPendingState] = useState(false);
  const serverCheckPendingRef = useRef(false);
  const serverCheckInFlightRef = useRef(false);
  const serverCheckReassertRef = useRef<number | null>(null);
  const confirmServerCheckRef = useRef<(() => Promise<void>) | null>(null);

  const rememberRestore = useCallback((pending: PendingRestore | null) => {
    pendingRestoreRef.current = pending;
    writePendingRestore(pending);
    setRestorePending(pending !== null);
  }, []);

  const commit = useCallback((next: AuthState) => {
    stateRef.current = next;
    tokenRef.current = next.token;
    setApiToken(next.token);
    setState(next);
  }, []);

  const setServerCheckPending = useCallback((pending: boolean) => {
    serverCheckPendingRef.current = pending;
    setServerCheckPendingState(pending);
    markServerCheckPending(pending);
  }, []);

  const persist = useCallback((next: AuthState) => {
    if (!next.token || !next.user) return;
    const pending =
      serverCheckPendingRef.current || readServerCheckPending();
    writeStoredSession({
      token: next.token,
      username: next.user.username,
      vault: next.vault,
      user: next.user,
      locked: next.locked,
      ...(pending ? { serverCheckPending: true } : {}),
    });
  }, []);

  const clearLocal = useCallback(() => {
    zeroize(dekRef.current);
    dekRef.current = null;
    tokenRef.current = null;
    setApiToken(null);
    clearDraftAttachments();
    releaseOutbox();
    clearStoredSession();
    ignoredLockRef.current = false;
    if (
      typeof window !== "undefined" &&
      serverCheckReassertRef.current !== null
    ) {
      window.clearTimeout(serverCheckReassertRef.current);
      serverCheckReassertRef.current = null;
    }
    serverCheckPendingRef.current = false;
    setServerCheckPendingState(false);
    rememberRestore(null);
  }, [rememberRestore]);

  const invalidateSession = useCallback(() => {
    const now = Date.now();
    const shouldNotify = now - lastUnauthorizedRef.current > 2000;
    lastUnauthorizedRef.current = now;
    clearLocal();
    commit(SIGNED_OUT);
    if (shouldNotify) {
      pushToast({
        message: t("auth.sessionEnded"),
        tone: "error",
      });
    }
  }, [clearLocal, commit, pushToast, t]);

  const serverLocked = useCallback(() => {
    const current = stateRef.current;
    if (!current.user || current.user.storage_mode === "plain") return;
    if (current.locked) return;
    if (pendingRestoreRef.current) {
      // While the server swaps the data it answers "locked" for a moment. If
      // the vault really is locked, that shows as soon as the restore ends.
      ignoredLockRef.current = true;
      return;
    }
    zeroize(dekRef.current);
    dekRef.current = null;
    setServerCheckPending(false);
    const next: AuthState = { ...current, status: "locked", locked: true };
    commit(next);
    persist(next);
    const now = Date.now();
    if (now - lastLockNoticeRef.current > 2000) {
      lastLockNoticeRef.current = now;
      pushToast({
        message: t("auth.vaultLockedNotice"),
        tone: "info",
      });
    }
  }, [commit, persist, pushToast, setServerCheckPending, t]);

  const serverUnlocked = useCallback(() => {
    const current = stateRef.current;
    if (!current.user || current.user.storage_mode === "plain") return;
    if (!current.locked) return;
    // The DEK lives only in memory; another tab unlocking the server session
    // does not give this tab the key its sealed cache needs, so stay locked
    // until the local unlock derives it.
    if (!dekRef.current) return;
    setServerCheckPending(false);
    const next: AuthState = { ...current, status: "unlocked", locked: false };
    commit(next);
    persist(next);
  }, [commit, persist, setServerCheckPending]);

  const userUpdated = useCallback(
    (data: UserUpdatedEvent["data"]) => {
      const current = stateRef.current;
      if (!current.user) return;
      const user = applyUserUpdate(current.user, data);
      if (user === current.user) return;
      const next: AuthState = { ...current, user };
      commit(next);
      persist(next);
    },
    [commit, persist],
  );

  const updateDisplayName = useCallback(
    async (displayName: string | null) => {
      const { user } = await api.updateProfile(displayName);
      userUpdated({
        user_id: user.id,
        username: user.username,
        display_name: user.display_name ?? null,
      });
      return user;
    },
    [userUpdated],
  );

  // A 423 while a locally-opened key is awaiting confirmation is just the
  // server session still being locked: confirm the key instead of dropping it.
  const handleApiLocked = useCallback(() => {
    if (
      serverCheckPendingRef.current &&
      dekRef.current &&
      stateRef.current.status === "unlocked"
    ) {
      void confirmServerCheckRef.current?.();
      return;
    }
    serverLocked();
  }, [serverLocked]);

  // Wire the non-React API helper to this provider. Declared before the boot
  // effect below so restore calls have their handlers in place.
  useEffect(() => {
    configureApi({
      getToken: () => tokenRef.current,
      onUnauthorized: invalidateSession,
      onLocked: handleApiLocked,
    });
    return () => {
      configureApi({
        getToken: () => null,
        onUnauthorized: null,
        onLocked: null,
      });
    };
  }, [handleApiLocked, invalidateSession]);

  const refreshSession = useCallback(async () => {
    const current = stateRef.current;
    if (!current.token) return;
    try {
      const session = await api.session();
      const encrypted = session.user.storage_mode === "encrypted";
      const locked = encrypted
        ? session.locked || !dekRef.current
        : false;
      if (locked) {
        zeroize(dekRef.current);
        dekRef.current = null;
      }
      const next: AuthState = {
        ...current,
        user: session.user,
        locked,
        status: locked ? "locked" : "unlocked",
      };
      commit(next);
      persist(next);
    } catch (error) {
      if (isApiError(error) && error.status === 401) {
        invalidateSession();
        return;
      }
      throw error;
    }
  }, [commit, invalidateSession, persist]);

  const settleWithRestore = useCallback(
    (restore: RestoreStatus | null): boolean => {
      const current = stateRef.current;
      if (!current.user || restoreStartingRef.current) return false;
      const userId = current.user.id;
      const result = settleRestore(
        restore,
        pendingRestoreRef.current,
        readSeenRestore(userId),
      );
      if (result.kind === "none") return false;
      rememberRestore(null);
      if (result.kind === "adopt" && restore) {
        writeSeenRestore(userId, restore.id);
        forgetAccountData(userId);
        purgeChatCache(userId);
        if (result.vault) {
          zeroize(dekRef.current);
          dekRef.current = null;
          setServerCheckPending(false);
          const next: AuthState = { ...current, vault: result.vault };
          commit(next);
          persist(next);
        }
        setDataEpoch((value) => value + 1);
      }
      if (ignoredLockRef.current) {
        ignoredLockRef.current = false;
        void refreshSession().catch(() => undefined);
      }
      return result.kind === "adopt" && result.vault !== null;
    },
    [commit, persist, refreshSession, rememberRestore, setServerCheckPending],
  );

  /** Before the stored vault is used: it may be the one from before. */
  const settlePendingRestore = useCallback(async () => {
    if (!pendingRestoreRef.current || restoreStartingRef.current) return;
    try {
      settleWithRestore(await api.driveRestoreStatus());
    } catch {
      // Offline or signed out; the caller finds out by itself.
    }
  }, [settleWithRestore]);

  const startRestore = useCallback(
    async (input: RestoreStart): Promise<RestoreStatus | null> => {
      const user = stateRef.current.user;
      const { dek, vault } = input.key;
      if (!user) {
        zeroize(dek);
        throw new Error(t("auth.signInAgainVault"));
      }
      const pending: PendingRestore = {
        user_id: user.id,
        backup_id: input.backupId,
        restore_id: null,
        previous_id: input.previousId,
        vault,
      };
      restoreStartingRef.current = true;
      // Remembered first: the server may act on a request whose reply is lost.
      rememberRestore(pending);
      try {
        const restore = await api.driveRestoreStart({
          backup_id: input.backupId,
          dek_b64: bytesToBase64(dek),
          vault,
          replace_existing: input.replaceExisting,
        });
        if (pendingRestoreRef.current === pending) {
          rememberRestore({ ...pending, restore_id: restore?.id ?? null });
        }
        return restore;
      } catch (error) {
        const refused =
          isApiError(error) && error.status >= 400 && error.status < 500;
        if (refused && pendingRestoreRef.current === pending) {
          rememberRestore(null);
        }
        throw error;
      } finally {
        zeroize(dek);
        restoreStartingRef.current = false;
      }
    },
    [rememberRestore, t],
  );

  /**
   * Ask the server to confirm a key that was verified against the local vault
   * while it was unreachable. Only one tab runs this at a time; transport
   * failures keep the key and pending mark, a rejection locks the vault.
   */
  const confirmServerCheck = useCallback(async () => {
    if (
      browserIsOffline() ||
      !serverCheckPendingRef.current ||
      serverCheckInFlightRef.current
    ) {
      return;
    }
    const current = stateRef.current;
    const dek = dekRef.current;
    if (
      !current.token ||
      !current.user ||
      current.status !== "unlocked" ||
      current.locked ||
      !dek
    ) {
      return;
    }
    const token = current.token;
    const lockUser = current.user.id || current.user.username;
    serverCheckInFlightRef.current = true;
    try {
      await serverCheckLock.run(lockUser, async () => {
        const latest = stateRef.current;
        const liveDek = dekRef.current;
        if (
          !serverCheckPendingRef.current ||
          latest.token !== token ||
          latest.status !== "unlocked" ||
          latest.locked ||
          !liveDek
        ) {
          return;
        }
        try {
          await api.unlock(bytesToBase64(liveDek));
          if (stateRef.current.token !== token || dekRef.current !== liveDek) {
            return;
          }
          setServerCheckPending(false);
        } catch (error) {
          if (stateRef.current.token !== token || dekRef.current !== liveDek) {
            return;
          }
          if (shouldKeepUnlockKey(error)) return;
          setServerCheckPending(false);
          if (isApiError(error) && error.status === 401) {
            try {
              await api.session();
            } catch (sessionError) {
              if (isApiError(sessionError) && sessionError.status === 401) {
                invalidateSession();
                return;
              }
            }
          }
          zeroize(dekRef.current);
          dekRef.current = null;
          const live = stateRef.current;
          if (!live.user) return;
          const locked: AuthState = { ...live, status: "locked", locked: true };
          commit(locked);
          persist(locked);
          pushToast({
            message: t("auth.serverRejectedKey"),
            tone: "error",
          });
        }
      });
    } catch {
      // Retry on the next online/visibility/interval trigger.
    } finally {
      serverCheckInFlightRef.current = false;
    }
  }, [commit, invalidateSession, persist, pushToast, setServerCheckPending, t]);

  useEffect(() => {
    confirmServerCheckRef.current = confirmServerCheck;
    return () => {
      confirmServerCheckRef.current = null;
    };
  }, [confirmServerCheck]);

  useEffect(() => {
    if (!serverCheckPending || state.status !== "unlocked" || !state.token) {
      return;
    }
    const retry = () => {
      if (!browserIsOffline()) void confirmServerCheck();
    };
    retry();
    const onVisibility = () => {
      if (document.visibilityState === "visible") retry();
    };
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(retry, 20_000);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(timer);
    };
  }, [confirmServerCheck, serverCheckPending, state.status, state.token]);

  /**
   * Open the stored tab session while the server is unreachable. Plain
   * accounts continue straight into the workspace; encrypted accounts either
   * continue with the last unlocked session or land on the local unlock screen,
   * which now verifies the vault secret offline. Only a missing session, a
   * 401 rejection or a missing encrypted vault sends someone back to sign in.
   */
  const restoreOffline = useCallback(
    (stored: StoredSession) => {
      const fallbackUser = storedFallbackUser(stored);
      if (!fallbackUser) {
        clearLocal();
        commit(SIGNED_OUT);
        return;
      }
      const encrypted = fallbackUser.storage_mode === "encrypted";
      if (encrypted && stored.vault?.mode !== "encrypted") {
        clearLocal();
        commit(SIGNED_OUT);
        pushToast({
          message: t("auth.noVaultInTab"),
          tone: "error",
        });
        return;
      }
      // An encrypted tab has no DEK after a reload (the key lives only in
      // memory), so continue on the local unlock screen instead of opening a
      // workspace that cannot read its sealed cache or confirm its key.
      const locked = encrypted ? true : false;
      const pending = encrypted && stored.serverCheckPending === true;
      const next: AuthState = {
        status: locked ? "locked" : "unlocked",
        user: fallbackUser,
        token: stored.token,
        vault: stored.vault ?? null,
        locked,
      };
      setServerCheckPending(pending);
      commit(next);
      persist(next);
      rememberRestore(readPendingRestore(fallbackUser.id));
      pushToast({
        message: t("auth.serverUnreachable"),
        tone: "error",
      });
    },
    [
      clearLocal,
      commit,
      persist,
      pushToast,
      rememberRestore,
      setServerCheckPending,
      t,
    ],
  );

  // Restore a tab session once on mount.
  useEffect(() => {
    let cancelled = false;
    const stored = readStoredSession();
    if (!stored) {
      commit(SIGNED_OUT);
      return;
    }

    tokenRef.current = stored.token;
    setApiToken(stored.token);

    if (browserIsOffline()) {
      restoreOffline(stored);
      return () => {
        cancelled = true;
      };
    }

    void api
      .session()
      .then(async (session) => {
        if (cancelled) return;
        if (
          session.user.storage_mode === "encrypted" &&
          stored.vault?.mode !== "encrypted"
        ) {
          clearLocal();
          commit(SIGNED_OUT);
          pushToast({
            message: t("auth.noVaultInTab"),
            tone: "error",
          });
          return;
        }
        const pending = readPendingRestore(session.user.id);
        let locked =
          session.user.storage_mode === "encrypted" ? session.locked : false;
        if (pending && locked) {
          // A reload in the seconds when the server swaps the data is no lock.
          const restore = await api.driveRestoreStatus().catch(() => null);
          if (cancelled) return;
          if (restore?.active && restore.phase !== "files") {
            locked = false;
            ignoredLockRef.current = true;
          }
        }
        // The DEK is memory-only. Even when the server session is still
        // unlocked after a reload, this tab has no key to open the sealed
        // cache, so require local unlock instead of entering a keyless workspace.
        if (session.user.storage_mode === "encrypted" && !dekRef.current) {
          locked = true;
        }
        const next: AuthState = {
          status: locked ? "locked" : "unlocked",
          user: session.user,
          token: stored.token,
          vault: stored.vault,
          locked,
        };
        const keepPending =
          locked &&
          session.user.storage_mode === "encrypted" &&
          stored.serverCheckPending === true;
        setServerCheckPending(keepPending);
        commit(next);
        persist(next);
        if (pending) rememberRestore(pending);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (isApiError(error) && error.status === 401) {
          invalidateSession();
          return;
        }
        // The server is unreachable. Keep the last known session so the
        // workspace can show its own unreachable state instead of dumping the
        // person back to a login form that cannot submit.
        restoreOffline(stored);
      });

    return () => {
      cancelled = true;
    };
  }, [
    clearLocal,
    commit,
    invalidateSession,
    persist,
    pushToast,
    rememberRestore,
    restoreOffline,
    setServerCheckPending,
    t,
  ]);

  /**
   * Send a locally verified vault key to `/auth/unlock`. Transport/5xx
   * failures keep the key for a retry once connectivity returns; a server
   * rejection or expired session zeroizes it. The 401 here usually means the
   * DEK was rejected, not that the session ended, so disambiguate first.
   */
  const unlockOnServer = useCallback(
    async (dek: Uint8Array): Promise<UnlockKeyDecision> => {
      if (browserIsOffline()) return "keep";
      let failure: unknown = null;
      try {
        await api.unlock(bytesToBase64(dek));
        return "unlock";
      } catch (error) {
        failure = error;
      }
      if (shouldKeepUnlockKey(failure)) return "keep";
      if (isApiError(failure) && failure.status === 401) {
        try {
          await api.session();
        } catch (sessionError) {
          if (isApiError(sessionError) && sessionError.status === 401) {
            invalidateSession();
            throw new Error(t("auth.sessionEnded"));
          }
        }
        throw new Error(t("auth.serverRejectedKey"));
      }
      throw failure;
    },
    [invalidateSession, t],
  );

  const establishSession = useCallback(
    async (
      result: AuthResponse,
      vault: Vault,
      mode: StorageMode,
      created: CreatedVault | null,
    ): Promise<LoginResult> => {
      const base: AuthState = {
        status: mode === "encrypted" ? "locked" : "unlocked",
        user: result.user,
        token: result.token,
        vault,
        locked: mode === "encrypted",
      };
      commit(base);
      persist(base);
      setServerCheckPending(false);

      if (mode !== "encrypted" || !created) {
        return { locked: false };
      }

      try {
        const decision = await unlockOnServer(created.dek);
        const live = stateRef.current;
        if (!live.user || live.token !== base.token) {
          zeroize(created.dek);
          return { locked: true };
        }
        zeroize(dekRef.current);
        dekRef.current = created.dek;
        const next: AuthState = { ...live, status: "unlocked", locked: false };
        commit(next);
        persist(next);
        setServerCheckPending(decision === "keep");
        return { locked: false };
      } catch {
        zeroize(created.dek);
        pushToast({
          message: t("auth.autoUnlockFailed"),
          tone: "error",
        });
        return { locked: true };
      }
    },
    [commit, persist, pushToast, setServerCheckPending, t, unlockOnServer],
  );

  const register = useCallback(
    async (input: RegisterInput): Promise<LoginResult> => {
      const username = input.username.trim();
      const { vault, created } = await prepareVault(
        username,
        input.mode,
        input.password,
        input.pin,
      );

      const request: RegisterRequest =
        input.mode === "encrypted" && created
          ? {
              username,
              password: input.password,
              storage_mode: "encrypted",
              vault: created.vault,
            }
          : {
              username,
              password: input.password,
              storage_mode: "plain",
              vault: { version: 1, mode: "plain" },
            };

      let result: AuthResponse;
      try {
        result = await api.register(request);
      } catch (error) {
        zeroize(created?.dek);
        throw error;
      }

      return establishSession(result, vault, input.mode, created);
    },
    [establishSession],
  );

  const setup = useCallback(
    async (input: SetupInput): Promise<LoginResult> => {
      const domain = normalizePublicUrl(input.publicUrl);
      if (!domain.ok) throw new Error(domain.message);
      const limit = parseMaxUsers(input.maxUsers);
      if (!limit.ok) throw new Error(limit.message);

      const username = input.username.trim();
      const { vault, created } = await prepareVault(
        username,
        input.mode,
        input.password,
        input.pin,
      );

      const request: SetupRequest =
        input.mode === "encrypted" && created
          ? {
              public_url: domain.url,
              max_users: limit.value,
              username,
              password: input.password,
              storage_mode: "encrypted",
              vault: created.vault,
            }
          : {
              public_url: domain.url,
              max_users: limit.value,
              username,
              password: input.password,
              storage_mode: "plain",
              vault: { version: 1, mode: "plain" },
            };

      let result: AuthResponse;
      try {
        result = await api.setup(request);
      } catch (error) {
        zeroize(created?.dek);
        throw error;
      }

      return establishSession(result, vault, input.mode, created);
    },
    [establishSession],
  );

  const login = useCallback(
    async (username: string, password: string): Promise<LoginResult> => {
      const result = await api.login({ username: username.trim(), password });
      const encryptedAccount = result.user.storage_mode === "encrypted";
      if (encryptedAccount && result.vault?.mode !== "encrypted") {
        // Fail closed: an encrypted account without its encrypted vault must
        // never enter an unlocked workspace. Aligns with boot/offline restore.
        clearLocal();
        commit(SIGNED_OUT);
        if (result.token) {
          void api
            .logout({
              token: result.token,
              timeoutMs: AUTH_NETWORK_TIMEOUT_MS,
              quiet: true,
            })
            .catch(() => undefined);
        }
        throw new Error(t("auth.noVaultInTab"));
      }
      const encrypted = encryptedAccount;
      const next: AuthState = {
        status: encrypted ? "locked" : "unlocked",
        user: result.user,
        token: result.token,
        vault: result.vault ?? null,
        locked: encrypted,
      };
      commit(next);
      persist(next);
      setServerCheckPending(false);
      if (!encrypted || !result.vault || result.vault.mode !== "encrypted") {
        return { locked: false };
      }

      if (vaultKekSource(result.vault) === "password") {
        // Password-wrapped vaults unlock from the password that was just
        // typed; the unlock page is only needed after a tab reload.
        let dek: Uint8Array;
        try {
          dek = await unlockVault(
            result.vault,
            password,
            result.user.username,
          );
        } catch {
          return { locked: true };
        }
        let decision: UnlockKeyDecision;
        try {
          decision = await unlockOnServer(dek);
        } catch {
          zeroize(dek);
          return { locked: true };
        }
        const live = stateRef.current;
        if (!live.user || live.token !== next.token) {
          zeroize(dek);
          return { locked: true };
        }
        zeroize(dekRef.current);
        dekRef.current = dek;
        const unlocked: AuthState = {
          ...live,
          status: "unlocked",
          locked: false,
        };
        commit(unlocked);
        persist(unlocked);
        setServerCheckPending(decision === "keep");
        return { locked: false };
      }

      return { locked: true };
    },
    [clearLocal, commit, persist, setServerCheckPending, t, unlockOnServer],
  );

  const unlock = useCallback(
    async (pin: string): Promise<void> => {
      await settlePendingRestore();
      const current = stateRef.current;
      if (!current.user) throw new Error(t("auth.signInAgainVault"));
      if (current.user.storage_mode === "plain") {
        const next: AuthState = { ...current, status: "unlocked", locked: false };
        commit(next);
        persist(next);
        setServerCheckPending(false);
        return;
      }
      if (!current.vault || current.vault.mode !== "encrypted") {
        throw new Error(t("auth.noVaultInTab"));
      }

      let dek: Uint8Array;
      try {
        dek = await unlockVault(current.vault, pin, current.user.username);
      } catch (error) {
        if (error instanceof VaultUnlockError) {
          throw new Error(
            error.code === "wrong_pin" || error.code === "verifier_mismatch"
              ? t("auth.wrongPin")
              : t("auth.unreadableVault"),
          );
        }
        throw error;
      }

      let decision: UnlockKeyDecision;
      try {
        decision = await unlockOnServer(dek);
      } catch (error) {
        zeroize(dek);
        throw error;
      }

      const live = stateRef.current;
      if (!live.user || live.token !== current.token) {
        zeroize(dek);
        throw new Error(t("auth.sessionEnded"));
      }
      zeroize(dekRef.current);
      dekRef.current = dek;
      const next: AuthState = { ...live, status: "unlocked", locked: false };
      commit(next);
      persist(next);
      setServerCheckPending(decision === "keep");
      if (decision === "keep" && typeof window !== "undefined") {
        // The unlock page marks `!online` right after this resolves. If the
        // server was online but answered 5xx/timeout, keep the pending mark
        // so the reconnect confirmation really runs.
        if (serverCheckReassertRef.current !== null) {
          window.clearTimeout(serverCheckReassertRef.current);
        }
        const token = next.token;
        serverCheckReassertRef.current = window.setTimeout(() => {
          serverCheckReassertRef.current = null;
          if (
            stateRef.current.token === token &&
            stateRef.current.status === "unlocked" &&
            !stateRef.current.locked &&
            dekRef.current === dek &&
            serverCheckPendingRef.current
          ) {
            markServerCheckPending(true);
          }
        }, 0);
      }
    },
    [
      commit,
      persist,
      setServerCheckPending,
      settlePendingRestore,
      t,
      unlockOnServer,
    ],
  );

  const lock = useCallback(async () => {
    const current = stateRef.current;
    const token = current.token;
    // Commit the local lock immediately: neither a slow/hung `/auth/lock` nor
    // an unmount can leave the DEK or workspace unlocked.
    zeroize(dekRef.current);
    dekRef.current = null;
    setServerCheckPending(false);
    if (current.user) {
      const next: AuthState = { ...current, status: "locked", locked: true };
      commit(next);
      persist(next);
    }
    if (!token) return;
    // Fire-and-forget with a short timeout: the UI must not wait on the
    // server to finish locking locally.
    void api
      .lock({
        token,
        timeoutMs: AUTH_NETWORK_TIMEOUT_MS,
        quiet: true,
      })
      .catch((error: unknown) => {
        if (stateRef.current.token !== token) return;
        if (isApiError(error) && error.status === 401) {
          invalidateSession();
          return;
        }
        pushToast({
          message: t("auth.lockNotConfirmed"),
          tone: "error",
        });
      });
  }, [commit, invalidateSession, persist, pushToast, setServerCheckPending, t]);

  const changeSecret = useCallback(
    async (kind: "password" | "pin", current: string, next: string) => {
      const before = stateRef.current;
      if (!before.user) throw new Error(t("auth.signInAgainVault"));
      const vault = before.vault;
      const moved =
        vault?.mode === "encrypted" && vaultKekSource(vault) === kind
          ? await changeVaultSecret(vault, current, next, before.user.username)
          : undefined;
      if (kind === "password") {
        await api.changePassword({
          current_password: current,
          new_password: next,
          ...(moved ? { vault: moved } : {}),
        });
      } else {
        if (!moved) throw new Error(t("auth.noVaultInTab"));
        await api.replaceVault(moved);
      }
      const live = stateRef.current;
      if (!moved || live.token !== before.token) return;
      const updated: AuthState = { ...live, vault: moved };
      commit(updated);
      persist(updated);
    },
    [commit, persist, t],
  );

  const logout = useCallback(async () => {
    const current = stateRef.current;
    const userId = current.user?.id;
    const token = current.token;
    releaseOutbox();
    // Clear local secrets/state first, then let the server call be best-effort
    // and bounded. A server that accepts the connection but never answers
    // must not keep the vault key or session alive.
    clearLocal();
    commit(SIGNED_OUT);
    resetPreferencesCache();
    if (token) {
      // Best-effort and non-blocking: local secrets/session are already gone.
      void api
        .logout({
          token,
          timeoutMs: AUTH_NETWORK_TIMEOUT_MS,
          quiet: true,
        })
        .catch(() => undefined);
    }
    // Signing out on purpose leaves nothing behind on a shared computer. An
    // expired session keeps the queue and chat cache for the next sign-in.
    if (userId) {
      purgeChatCache(userId);
      await wipeOutbox(userId).catch(() => undefined);
    }
  }, [clearLocal, commit]);

  const kekSource = useMemo<"pin" | "password" | null>(() => {
    if (!state.vault || state.vault.mode !== "encrypted") return null;
    return vaultKekSource(state.vault);
  }, [state.vault]);

  const getDek = useCallback(() => dekRef.current, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      storageMode: state.user?.storage_mode ?? null,
      kekSource,
      register,
      setup,
      login,
      unlock,
      startRestore,
      settleWithRestore,
      restorePending,
      dataEpoch,
      lock,
      changeSecret,
      logout,
      refreshSession,
      invalidateSession,
      serverLocked,
      serverUnlocked,
      userUpdated,
      updateDisplayName,
      getDek,
    }),
    [
      state,
      kekSource,
      getDek,
      register,
      setup,
      login,
      unlock,
      startRestore,
      settleWithRestore,
      restorePending,
      dataEpoch,
      lock,
      changeSecret,
      logout,
      refreshSession,
      invalidateSession,
      serverLocked,
      serverUnlocked,
      userUpdated,
      updateDisplayName,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** A short, specific error line for auth forms. */
export function authErrorMessage(
  error: unknown,
  localize?: (key: TranslationKey) => string,
): string {
  const tr = localize ?? ((key: TranslationKey) => translate("en", key));
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return tr("auth.badCredentials");
    }
    if (error.status === 403 && error.code === "registration_closed") {
      return tr("auth.registrationClosedHint");
    }
    return error.displayMessage;
  }
  if (error instanceof VaultUnlockError) {
    return error.code === "wrong_pin" || error.code === "verifier_mismatch"
      ? tr("auth.wrongPin")
      : tr("auth.unreadableVault");
  }
  if (error instanceof Error) {
    // Only messages that this app generated from a translation key are safe to
    // show; raw exception text can leak internals or server details.
    const safeKeys: TranslationKey[] = [
      "auth.wrongPin",
      "auth.unreadableVault",
      "auth.serverRejectedKey",
      "auth.sessionEnded",
      "auth.noVaultInTab",
    ];
    const known = safeKeys.find((key) => tr(key) === error.message);
    return known ? error.message : tr("auth.genericError");
  }
  return tr("auth.genericError");
}
