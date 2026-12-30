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
  unlockVault,
  vaultKekSource,
  VaultUnlockError,
  zeroize,
  type CreatedVault,
} from "@/lib/crypto";
import { normalizePublicUrl, parseMaxUsers } from "@/lib/instance";
import {
  clearStoredSession,
  readStoredSession,
  writeStoredSession,
} from "@/lib/storage";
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
}

const AuthContext = createContext<AuthContextValue | null>(null);

const SIGNED_OUT: AuthState = {
  status: "signedOut",
  user: null,
  token: null,
  vault: null,
  locked: false,
};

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

  const persist = useCallback((next: AuthState) => {
    if (!next.token || !next.user) return;
    writeStoredSession({
      token: next.token,
      username: next.user.username,
      vault: next.vault,
      user: next.user,
      locked: next.locked,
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
  }, [commit, persist, pushToast, t]);

  const serverUnlocked = useCallback(() => {
    const current = stateRef.current;
    if (!current.user || current.user.storage_mode === "plain") return;
    if (!current.locked) return;
    const next: AuthState = { ...current, status: "unlocked", locked: false };
    commit(next);
    persist(next);
  }, [commit, persist]);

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

  // Wire the non-React API helper to this provider. Declared before the boot
  // effect below so restore calls have their handlers in place.
  useEffect(() => {
    configureApi({
      getToken: () => tokenRef.current,
      onUnauthorized: invalidateSession,
      onLocked: serverLocked,
    });
    return () => {
      configureApi({
        getToken: () => null,
        onUnauthorized: null,
        onLocked: null,
      });
    };
  }, [invalidateSession, serverLocked]);

  const refreshSession = useCallback(async () => {
    const current = stateRef.current;
    if (!current.token) return;
    try {
      const session = await api.session();
      const locked =
        session.user.storage_mode === "encrypted" ? session.locked : false;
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
        if (result.vault) {
          zeroize(dekRef.current);
          dekRef.current = null;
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
    [commit, persist, refreshSession, rememberRestore],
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

    void api
      .session()
      .then(async (session) => {
        if (cancelled) return;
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
        const next: AuthState = {
          status: locked ? "locked" : "unlocked",
          user: session.user,
          token: stored.token,
          vault: stored.vault,
          locked,
        };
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
        const fallbackUser = stored.user ?? null;
        if (!fallbackUser) {
          clearLocal();
          commit(SIGNED_OUT);
          return;
        }
        const locked =
          stored.locked ??
          (fallbackUser.storage_mode === "encrypted" ||
            stored.vault?.mode === "encrypted");
        const next: AuthState = {
          status: locked ? "locked" : "unlocked",
          user: fallbackUser,
          token: stored.token,
          vault: stored.vault,
          locked,
        };
        commit(next);
        persist(next);
        rememberRestore(readPendingRestore(fallbackUser.id));
        pushToast({
          message: t("auth.serverUnreachable"),
          tone: "error",
        });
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
    t,
  ]);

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

      if (mode !== "encrypted" || !created) {
        return { locked: false };
      }

      try {
        await api.unlock(bytesToBase64(created.dek));
        zeroize(dekRef.current);
        dekRef.current = created.dek;
        const next: AuthState = { ...base, status: "unlocked", locked: false };
        commit(next);
        persist(next);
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
    [commit, persist, pushToast, t],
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
      const encrypted =
        result.user.storage_mode === "encrypted" &&
        result.vault?.mode === "encrypted";
      const next: AuthState = {
        status: encrypted ? "locked" : "unlocked",
        user: result.user,
        token: result.token,
        vault: result.vault ?? null,
        locked: encrypted,
      };
      commit(next);
      persist(next);
      if (!encrypted || !result.vault || result.vault.mode !== "encrypted") {
        return { locked: false };
      }

      if (vaultKekSource(result.vault) === "password") {
        // Password-wrapped vaults unlock from the password that was just
        // typed; the unlock page is only needed after a tab reload.
        try {
          const dek = await unlockVault(
            result.vault,
            password,
            result.user.username,
          );
          try {
            await api.unlock(bytesToBase64(dek));
          } catch (error) {
            zeroize(dek);
            throw error;
          }
          zeroize(dekRef.current);
          dekRef.current = dek;
          const unlocked: AuthState = { ...next, status: "unlocked", locked: false };
          commit(unlocked);
          persist(unlocked);
          return { locked: false };
        } catch (error) {
          if (isApiError(error) && error.status === 401) invalidateSession();
          return { locked: true };
        }
      }

      return { locked: true };
    },
    [commit, persist],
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

      try {
        await api.unlock(bytesToBase64(dek));
      } catch (error) {
        zeroize(dek);
        if (isApiError(error) && error.status === 401) {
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
        throw error;
      }

      zeroize(dekRef.current);
      dekRef.current = dek;
      const next: AuthState = { ...current, status: "unlocked", locked: false };
      commit(next);
      persist(next);
    },
    [commit, invalidateSession, persist, settlePendingRestore, t],
  );

  const lock = useCallback(async () => {
    const current = stateRef.current;
    try {
      await api.lock();
    } catch (error) {
      if (isApiError(error) && error.status === 401) {
        invalidateSession();
        return;
      }
      pushToast({
        message: t("auth.lockNotConfirmed"),
        tone: "error",
      });
    }
    zeroize(dekRef.current);
    dekRef.current = null;
    if (!current.user) return;
    const next: AuthState = { ...current, status: "locked", locked: true };
    commit(next);
    persist(next);
  }, [commit, invalidateSession, persist, pushToast, t]);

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
    const userId = stateRef.current.user?.id;
    releaseOutbox();
    try {
      await api.logout();
    } catch {
      // The token may already be invalid, or the server may be down. Local
      // state is cleared either way.
    }
    clearLocal();
    commit(SIGNED_OUT);
    resetPreferencesCache();
    // Signing out on purpose leaves nothing behind on a shared computer. An
    // expired session keeps the queue for the next sign-in.
    if (userId) await wipeOutbox(userId);
  }, [clearLocal, commit]);

  const kekSource = useMemo<"pin" | "password" | null>(() => {
    if (!state.vault || state.vault.mode !== "encrypted") return null;
    return vaultKekSource(state.vault);
  }, [state.vault]);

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
    }),
    [
      state,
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
  if (error instanceof Error) return error.message;
  return tr("auth.genericError");
}
