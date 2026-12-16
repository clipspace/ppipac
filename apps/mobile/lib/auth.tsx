/**
 * Auth owns the session token and the one piece of key material the app holds:
 * the DEK, in memory only. The server can read content while its vault is
 * unlocked; this app must not pretend otherwise.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  VaultUnlockError,
  bytesToBase64,
  createVault,
  kdfNeedsRefresh,
  pinMeetsMinimum,
  rewrapVault,
  unlockVault,
  vaultKekSource,
  zeroize,
} from "@ppipac/client-core";
import type {
  KekSource,
  LoginResponse,
  StorageMode,
  User,
  Vault,
} from "@ppipac/contracts";

import { api, setApiBaseUrl, setApiStatusHandlers, setApiToken } from "./api";
import type { AuthStatus } from "./auth-route";
import { success, warn } from "./haptics";
import { isNetworkFailure, offlineCopy } from "./offline";
import { unregisterPushToken } from "./push";
import {
  MAX_PIN_ATTEMPTS,
  QuickUnlockError,
  disableQuickBio as disableQuickBioStore,
  disableQuickDevice as disableQuickDeviceStore,
  disableQuickPin as disableQuickPinStore,
  enableQuickBio as enableQuickBioStore,
  enableQuickDevice as enableQuickDeviceStore,
  forgetQuickDevice,
  enableQuickPin as enableQuickPinStore,
  openQuickBio,
  openQuickDevice,
  openQuickPin,
  readQuickUnlockState,
  rememberQuickDevice,
  wipeQuickUnlock,
  type QuickUnlockState,
} from "./quick-unlock";
import { clearQueryCache, purgeMessageCache } from "./query";
import { signInError, type SignInStep } from "./sign-in";
import {
  clearSession,
  loadServerUrl,
  readSession,
  saveServerUrl,
  writeSession,
  type StoredSession,
} from "./settings";
import {
  RESTORE_DEADLINE_MS,
  advanceEpoch,
  epochIsCurrent,
  settleWithin,
} from "./startup";

export type { AuthStatus };

interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  serverUrl: string | null;
  storageMode: StorageMode | null;
  /** Secret needed to unlock the vault: the account password or a PIN. */
  kekSource: KekSource | null;
  /** Device-local PIN / biometric unlock, null until the keystore is read. */
  quickUnlock: QuickUnlockState | null;
  restoreError: string | null;
  /** A session is on this device, so its cache can be opened without the server. */
  hasStoredSession: boolean;
  /** Base64 DEK for the current session. Kept in a ref-like closure. */
  sessionToken: string | null;
  signIn: (
    username: string,
    password: string,
    onStep?: (step: SignInStep) => void,
  ) => Promise<void>;
  registerAccount: (input: {
    username: string;
    password: string;
    mode: StorageMode;
    pin?: string;
  }) => Promise<void>;
  unlock: (pin: string) => Promise<void>;
  unlockWithQuickPin: (pin: string) => Promise<void>;
  unlockWithQuickBio: () => Promise<void>;
  enableQuickPin: (pin: string) => Promise<void>;
  enableQuickBio: () => Promise<void>;
  /** Keep the sealed DEK so the next launch needs no prompt. */
  enableQuickDevice: () => Promise<void>;
  disableQuickUnlock: (kind: "pin" | "bio" | "device") => Promise<void>;
  refreshQuickUnlock: () => Promise<void>;
  lock: () => Promise<void>;
  lockFromServer: () => void;
  logout: () => Promise<void>;
  retryRestore: () => Promise<void>;
  /** Open the app on the cached session when the server is unreachable. */
  continueOffline: () => void;
  changeServer: (url: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

function hasEncryptedVault(vault: Vault | null): vault is Extract<Vault, { mode: "encrypted" }> {
  return Boolean(vault && vault.mode === "encrypted");
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("booting");
  const [user, setUser] = useState<User | null>(null);
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [kekSource, setKekSource] = useState<KekSource | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [hasStoredSession, setHasStoredSession] = useState(false);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [quickUnlock, setQuickUnlock] = useState<QuickUnlockState | null>(null);

  const sessionRef = useRef<StoredSession | null>(null);
  const dekRef = useRef<Uint8Array | null>(null);
  const statusRef = useRef<AuthStatus>("booting");
  const mountedRef = useRef(true);
  /**
   * Bumped whenever an unlock starts. A lock in flight captures the value it
   * began in and may only apply its later effects while it is still current.
   */
  const lifecycleEpoch = useRef(0);
  /** A late restore may not overwrite a newer one (or a retry). */
  const restoreToken = useRef(0);

  const setAuthStatus = useCallback((next: AuthStatus) => {
    statusRef.current = next;
    if (mountedRef.current) setStatus(next);
  }, []);

  const refreshQuickUnlock = useCallback(async () => {
    try {
      const next = await readQuickUnlockState();
      if (mountedRef.current) setQuickUnlock(next);
    } catch {
      if (mountedRef.current) {
        setQuickUnlock({
          pin: false,
          bio: false,
          auto: false,
          device: false,
          attemptsLeft: MAX_PIN_ATTEMPTS,
        });
      }
    }
  }, []);

  /**
   * Store the open DEK behind the OS keystore so the next launch is instant.
   * Signing out, five wrong PINs, a server-side 401 or a server change wipes it.
   */
  const rememberDevice = useCallback(async (dek: Uint8Array) => {
    try {
      await rememberQuickDevice(dek);
    } catch {
      // Convenience only; the password still unlocks.
    }
  }, []);

  /**
   * Old vaults were wrapped with 64 MiB / three Argon2 passes, which costs
   * seconds on a phone. Once the DEK is open, re-wrap it with today's cost and
   * store that on the server. Failure is silent: the old vault still works.
   */
  const refreshVaultCost = useCallback(
    async (session: StoredSession, secret: string, dek: Uint8Array) => {
      const vault = session.vault;
      if (!hasEncryptedVault(vault) || !kdfNeedsRefresh(vault.kdf)) return;
      try {
        const rewrapped = await rewrapVault(
          vault,
          dek,
          session.user.username,
          secret,
        );
        const answer = await api.replaceVault(rewrapped);
        const next = answer.vault.mode === "encrypted" ? answer.vault : rewrapped;
        const current = sessionRef.current;
        if (!current || current.token !== session.token) return;
        sessionRef.current = { ...current, vault: next };
        setKekSource(vaultKekSource(next));
        void writeSession(sessionRef.current);
      } catch {
        // Keep the stored vault; the next unlock tries again.
      }
    },
    [],
  );

  const adoptSession = useCallback(
    (session: StoredSession, nextStatus: AuthStatus) => {
      sessionRef.current = session;
      setApiToken(session.token);
      setSessionToken(session.token);
      setUser(session.user);
      setAuthStatus(nextStatus);
      void writeSession(session);
    },
    [setAuthStatus],
  );

  const dropSession = useCallback(() => {
    sessionRef.current = null;
    zeroize(dekRef.current);
    dekRef.current = null;
    setApiToken(null);
    setSessionToken(null);
    setUser(null);
    setKekSource(null);
    setHasStoredSession(false);
    void clearSession();
    void wipeQuickUnlock()
      .catch(() => undefined)
      .then(() => {
        if (mountedRef.current) {
          setQuickUnlock({
            pin: false,
            bio: false,
            auto: true,
            device: false,
            attemptsLeft: MAX_PIN_ATTEMPTS,
          });
        }
      });
  }, []);

  const lockLocally = useCallback(() => {
    zeroize(dekRef.current);
    dekRef.current = null;
    purgeMessageCache();
    setAuthStatus("locked");
  }, [setAuthStatus]);

  /* --------------------------------------------------------------- restore */

  const restore = useCallback(async () => {
    const token = ++restoreToken.current;
    const current = () => restoreToken.current === token;
    const apply = (next: AuthStatus) => {
      if (current()) setAuthStatus(next);
    };

    // A resume while locked should not flash the boot screen; a cold start and
    // a retry from the failure screen should.
    if (statusRef.current !== "locked") setAuthStatus("booting");
    setRestoreError(null);

    const work = (async () => {
      try {
        // The keystore can hang forever: it is inside the deadline too.
        await refreshQuickUnlock();
        const configured = await loadServerUrl();
        if (!current()) return;
        if (!configured) {
          apply("needs_setup");
          return;
        }
        setServerUrl(configured);
        setApiBaseUrl(configured);

        const stored = await readSession();
        if (!current()) return;
        if (!stored) {
          apply("signed_out");
          return;
        }

        setHasStoredSession(true);
        sessionRef.current = stored;
        setApiToken(stored.token);
        setSessionToken(stored.token);
        setUser(stored.user);

        const snapshot = await api.session();
        if (!current()) return;
        const merged: StoredSession = {
          ...stored,
          user: snapshot.user,
          serverUrl: configured,
        };
        sessionRef.current = merged;
        setUser(snapshot.user);
        void writeSession(merged);

        if (snapshot.user.storage_mode === "encrypted") {
          if (!hasEncryptedVault(stored.vault)) {
            dropSession();
            setRestoreError(
              "This session has no vault. Sign in again to restore access.",
            );
            apply("signed_out");
            return;
          }
          setKekSource(vaultKekSource(stored.vault));

          // Automatic unlock: the DEK was sealed by the OS keystore on the last
          // successful unlock. The server still has to accept it, so a key that
          // went stale (sign-out elsewhere, new vault) lands on the unlock screen.
          const auto = await openQuickDevice(
            stored.user.username,
            stored.vault,
          ).catch(() => null);
          if (!current()) {
            if (auto) zeroize(auto);
            return;
          }
          if (auto) {
            try {
              // This is an unlock too: a lock in flight must not apply after it.
              lifecycleEpoch.current = advanceEpoch(lifecycleEpoch.current);
              await api.unlock(bytesToBase64(auto));
              if (!current()) {
                zeroize(auto);
                return;
              }
              dekRef.current = auto;
              apply("unlocked");
              return;
            } catch {
              zeroize(auto);
            }
          }
          apply("locked");
        } else {
          apply("unlocked");
        }
      } catch (error) {
        if (!current()) return;
        const code =
          error && typeof error === "object" && "status" in error
            ? Number((error as { status: unknown }).status)
            : -1;
        if (code === 401) {
          dropSession();
          apply("signed_out");
          return;
        }
        setRestoreError(
          "The server could not be reached. Check that it is running and on the same network.",
        );
        apply("restore_failed");
      }
    })();

    const outcome = await settleWithin(work, RESTORE_DEADLINE_MS);
    if (outcome === "timeout" && current()) {
      // Invalidate the slow work so it cannot overwrite this screen if it
      // happens to finish later.
      restoreToken.current = advanceEpoch(restoreToken.current);
      setRestoreError(
        "The server or the device key did not answer. Check the connection and try again.",
      );
      setAuthStatus("restore_failed");
    }
  }, [dropSession, refreshQuickUnlock, setAuthStatus]);

  useEffect(() => {
    mountedRef.current = true;
    void restore();
    return () => {
      mountedRef.current = false;
      zeroize(dekRef.current);
      dekRef.current = null;
    };
  }, [restore]);

  /* --------------------------------------------------- global 401 / 423 */

  useEffect(() => {
    setApiStatusHandlers({
      onUnauthorized: () => {
        if (statusRef.current === "booting" || statusRef.current === "signed_out") {
          return;
        }
        dropSession();
        setAuthStatus("signed_out");
      },
      onLocked: () => {
        if (statusRef.current !== "unlocked") return;
        lockLocally();
        warn();
      },
    });
    return () => setApiStatusHandlers({ onUnauthorized: null, onLocked: null });
  }, [dropSession, lockLocally, setAuthStatus]);

  /* ---------------------------------------------------------------- actions */

  const signIn = useCallback(
    async (
      username: string,
      password: string,
      onStep?: (step: SignInStep) => void,
    ) => {
      onStep?.("signing_in");
      const origin = serverUrl ?? (await loadServerUrl());
      if (!origin) {
        setAuthStatus("needs_setup");
        throw new Error("Choose a server first.");
      }
      setApiBaseUrl(origin);
      const response: LoginResponse = await api.login({
        username: username.trim(),
        password,
      });

      if (!response.user || typeof response.user.username !== "string") {
        throw new Error("The server sent an unexpected response.");
      }

      const session: StoredSession = {
        token: response.token,
        user: response.user,
        vault: response.vault ?? null,
        serverUrl: origin,
      };
      setRestoreError(null);
      setServerUrl(origin);
      // The unlock below is authorized by this login's token, but
      // adoptSession (which normally sets it) only runs once the vault is
      // open. Without this line a fresh sign-in called api.unlock with no
      // Authorization header, so the server answered 401 before the handler.
      setApiToken(response.token);

      if (response.user.storage_mode === "encrypted") {
        if (!hasEncryptedVault(response.vault)) {
          setApiToken(null);
          throw new Error("This encrypted account has no vault on the server.");
        }
        const source = vaultKekSource(response.vault);
        setKekSource(source);

        if (source === "password") {
          // The password that just opened the account also unwraps the vault.
          // Open it *before* exposing the locked screen: adopting a locked
          // session first sent the user to the unlock screen for a moment (or
          // for good, when the request failed) and asked for the same password
          // twice.
          let dek: Uint8Array;
          onStep?.("opening_vault");
          try {
            dek = await unlockVault(
              response.vault,
              password,
              response.user.username,
            );
          } catch (cause) {
            setApiToken(null);
            throw signInError(cause, "vault");
          }
          onStep?.("unlocking_server");
          try {
            await api.unlock(bytesToBase64(dek));
          } catch (cause) {
            zeroize(dek);
            // The login was valid and its token already authorized this
            // request, so keep the session in the locked state: the user
            // lands on the unlock screen with a working token and can retry
            // there, exactly like a stored-but-locked session after
            // restore(). The error is still reported to the login screen.
            adoptSession(session, "locked");
            throw signInError(cause, "server");
          }
          dekRef.current = dek;
          adoptSession(session, "unlocked");
          await rememberDevice(dek);
          void refreshVaultCost(session, password, dek);
        } else {
          // A vault wrapped with a separate PIN needs that PIN, which the
          // account password cannot supply.
          adoptSession(session, "locked");
        }
      } else {
        adoptSession(session, "unlocked");
      }
      success();
    },
    [adoptSession, refreshVaultCost, rememberDevice, serverUrl, setAuthStatus],
  );

  const registerAccount = useCallback(
    async (input: {
      username: string;
      password: string;
      mode: StorageMode;
      pin?: string;
    }) => {
      const origin = serverUrl ?? (await loadServerUrl());
      if (!origin) {
        setAuthStatus("needs_setup");
        throw new Error("Choose a server first.");
      }
      setApiBaseUrl(origin);

      const username = input.username.trim();
      let dek: Uint8Array | null = null;

      try {
        let vault: Vault;
        if (input.mode === "encrypted") {
          const usePin = Boolean(input.pin);
          if (usePin && input.pin && !pinMeetsMinimum(input.pin)) {
            throw new Error("The vault PIN needs at least 6 characters.");
          }
          const secret = usePin && input.pin ? input.pin : input.password;
          const created = await createVault(
            username,
            secret,
            undefined,
            usePin ? "pin" : "password",
          );
          vault = created.vault;
          dek = created.dek;
          setKekSource(usePin ? "pin" : "password");
        } else {
          vault = { version: 1, mode: "plain" };
          setKekSource(null);
        }

        const response = await api.register({
          username,
          password: input.password,
          storage_mode: input.mode,
          vault,
        } as Parameters<typeof api.register>[0]);

        const session: StoredSession = {
          token: response.token,
          user: response.user,
          vault,
          serverUrl: origin,
        };
        setRestoreError(null);
        setServerUrl(origin);
        adoptSession(session, input.mode === "encrypted" ? "locked" : "unlocked");

        if (input.mode === "encrypted" && dek) {
          await api.unlock(bytesToBase64(dek));
          dekRef.current = dek;
          void rememberDevice(dek);
          dek = null;
          setAuthStatus("unlocked");
        }
        success();
      } catch (error) {
        if (dek) {
          zeroize(dek);
          dek = null;
        }
        throw error;
      }
    },
    [adoptSession, serverUrl, setAuthStatus],
  );

  /** Send a DEK the keystore just released; the server verifies it. */
  const unlockWithCachedDek = useCallback(
    async (dek: Uint8Array) => {
      if (!sessionRef.current) {
        zeroize(dek);
        throw new Error("Sign in first.");
      }
      // An unlock is starting: a lock that is still awaiting the keystore or
      // the server must not apply its results after this point.
      lifecycleEpoch.current = advanceEpoch(lifecycleEpoch.current);
      try {
        await api.unlock(bytesToBase64(dek));
      } catch (error) {
        zeroize(dek);
        if (isNetworkFailure(error)) {
          // A transport failure is not a rejected key: say what it is.
          throw new Error(offlineCopy("unlock"));
        }
        throw new VaultUnlockError(
          "wrong_pin",
          "The server did not accept the saved key. Unlock with your password.",
        );
      }
      zeroize(dekRef.current);
      dekRef.current = dek;
      setAuthStatus("unlocked");
      void rememberDevice(dek);
      success();
    },
    [rememberDevice, setAuthStatus],
  );

  const unlockWithQuickPin = useCallback(
    async (pin: string) => {
      const session = sessionRef.current;
      if (!session || !hasEncryptedVault(session.vault)) {
        throw new Error("Sign in first.");
      }
      try {
        const dek = await openQuickPin(session.user.username, session.vault, pin);
        await unlockWithCachedDek(dek);
      } finally {
        // Wrong attempts and a wipe are reflected in the label right away.
        await refreshQuickUnlock();
      }
    },
    [refreshQuickUnlock, unlockWithCachedDek],
  );

  const unlockWithQuickBio = useCallback(
    async () => {
      const session = sessionRef.current;
      if (!session || !hasEncryptedVault(session.vault)) {
        throw new Error("Sign in first.");
      }
      try {
        const dek = await openQuickBio(session.user.username, session.vault);
        await unlockWithCachedDek(dek);
      } finally {
        await refreshQuickUnlock();
      }
    },
    [refreshQuickUnlock, unlockWithCachedDek],
  );

  const currentDek = useCallback(() => {
    const dek = dekRef.current;
    if (!dek) throw new QuickUnlockError("missing", "Unlock the vault first.");
    return dek;
  }, []);

  const enableQuickPin = useCallback(
    async (pin: string) => {
      const session = sessionRef.current;
      if (!session) throw new Error("Sign in first.");
      await enableQuickPinStore(session.user.username, pin, currentDek());
      await refreshQuickUnlock();
      success();
    },
    [currentDek, refreshQuickUnlock],
  );

  const enableQuickBio = useCallback(async () => {
    await enableQuickBioStore(currentDek());
    await refreshQuickUnlock();
    success();
  }, [currentDek, refreshQuickUnlock]);

  const enableQuickDevice = useCallback(async () => {
    await enableQuickDeviceStore(currentDek());
    await refreshQuickUnlock();
    success();
  }, [currentDek, refreshQuickUnlock]);

  const disableQuickUnlock = useCallback(
    async (kind: "pin" | "bio" | "device") => {
      if (kind === "pin") await disableQuickPinStore();
      else if (kind === "bio") await disableQuickBioStore();
      else await disableQuickDeviceStore();
      await refreshQuickUnlock();
    },
    [refreshQuickUnlock],
  );

  const unlock = useCallback(
    async (pin: string) => {
      const session = sessionRef.current;
      if (!session) throw new Error("Sign in first.");
      const vault = session.vault;
      if (!hasEncryptedVault(vault)) {
        setAuthStatus("unlocked");
        return;
      }

      // An unlock is starting: a lock in flight may no longer apply.
      lifecycleEpoch.current = advanceEpoch(lifecycleEpoch.current);
      const dek = await unlockVault(vault, pin, session.user.username);
      try {
        await api.unlock(bytesToBase64(dek));
      } catch (error) {
        zeroize(dek);
        if (isNetworkFailure(error)) throw new Error(offlineCopy("unlock"));
        throw new VaultUnlockError(
          "wrong_pin",
          error instanceof Error
            ? "The server did not accept that key. Check the PIN and try again."
            : "The server did not accept that key.",
        );
      }

      zeroize(dekRef.current);
      dekRef.current = dek;
      setAuthStatus("unlocked");
      void rememberDevice(dek);
      void refreshVaultCost(session, pin, dek);
      success();
    },
    [refreshVaultCost, rememberDevice, setAuthStatus],
  );

  const lock = useCallback(async () => {
    const epoch = lifecycleEpoch.current;
    const current = () => epochIsCurrent(epoch, lifecycleEpoch.current);
    const encrypted = sessionRef.current?.user.storage_mode === "encrypted";
    lockLocally();
    if (encrypted) {
      // "Lock" means ask next time, so drop the saved key. The automatic
      // unlock setting stays on for the unlock after this one.
      await forgetQuickDevice().catch(() => undefined);
      // An unlock that started while the keystore was busy owns the state now:
      // do not refresh over it, and never call api.lock behind its back.
      if (!current()) return;
      await refreshQuickUnlock();
      if (!current()) return;
    }
    if (!encrypted) return;
    if (!current()) return;
    try {
      await api.lock();
    } catch {
      // The local lock already happened. The server will drop its key on idle.
    }
  }, [lockLocally, refreshQuickUnlock]);

  const lockFromServer = useCallback(() => {
    if (statusRef.current === "unlocked") lockLocally();
  }, [lockLocally]);

  const logout = useCallback(async () => {
    try {
      await unregisterPushToken();
    } catch {
      // The device may not have registered at all.
    }
    try {
      await api.logout();
    } catch {
      // Revoking a token we are about to forget is best effort.
    }
    lockLocally();
    dropSession();
    clearQueryCache();
    setRestoreError(null);
    setAuthStatus("signed_out");
  }, [dropSession, lockLocally, setAuthStatus]);

  const retryRestore = useCallback(async () => {
    await restore();
  }, [restore]);

  /**
   * Enter the app on the stored session when the server is unreachable.
   *
   * The vault rules do not move: a plain account opens its inbox, an encrypted
   * one still lands on the unlock screen. Unlocking stays a server conversation
   * on purpose — the server is what rejects a key that went stale (signed out
   * elsewhere, vault re-wrapped), and offline the app cannot ask. Cached chats
   * in the inbox are all a locked account is allowed to see anyway.
   */
  const continueOffline = useCallback(() => {
    const session = sessionRef.current;
    if (!session) {
      setAuthStatus("signed_out");
      return;
    }
    setRestoreError(null);
    if (session.user.storage_mode === "encrypted") {
      if (!hasEncryptedVault(session.vault)) {
        dropSession();
        setAuthStatus("signed_out");
        return;
      }
      setKekSource(vaultKekSource(session.vault));
      setAuthStatus("locked");
      return;
    }
    setAuthStatus("unlocked");
  }, [dropSession, setAuthStatus]);

  const changeServer = useCallback(
    async (rawUrl: string) => {
      const normalized = await saveServerUrl(rawUrl);
      setApiBaseUrl(normalized);
      setServerUrl(normalized);
      if (sessionRef.current) {
        lockLocally();
        dropSession();
        clearQueryCache();
      }
      setRestoreError(null);
      setAuthStatus("signed_out");
    },
    [dropSession, lockLocally, setAuthStatus],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      serverUrl,
      storageMode: user?.storage_mode ?? null,
      kekSource,
      quickUnlock,
      restoreError,
      hasStoredSession,
      sessionToken,
      signIn,
      registerAccount,
      unlock,
      unlockWithQuickPin,
      unlockWithQuickBio,
      enableQuickPin,
      enableQuickBio,
      enableQuickDevice,
      disableQuickUnlock,
      refreshQuickUnlock,
      lock,
      lockFromServer,
      logout,
      retryRestore,
      continueOffline,
      changeServer,
    }),
    [
      changeServer,
      continueOffline,
      disableQuickUnlock,
      enableQuickBio,
      enableQuickDevice,
      enableQuickPin,
      hasStoredSession,
      lock,
      lockFromServer,
      logout,
      quickUnlock,
      refreshQuickUnlock,
      registerAccount,
      kekSource,
      restoreError,
      retryRestore,
      serverUrl,
      sessionToken,
      signIn,
      status,
      unlock,
      unlockWithQuickBio,
      unlockWithQuickPin,
      user,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
