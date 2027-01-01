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
  changeVaultSecret,
  rewrapVault,
  unlockVault,
  vaultKekSource,
  zeroize,
} from "@ppipac/client-core";
import type {
  EncryptedVault,
  KekSource,
  LoginResponse,
  User,
  Vault,
} from "@ppipac/contracts";

import {
  api,
  getConnectivity,
  reportNetworkFailure,
  setApiBaseUrl,
  setApiStatusHandlers,
  setApiToken,
  subscribeConnectivity,
} from "./api";
import { runAccountReset } from "./account-reset";
import type { AuthStatus } from "./auth-route";
import {
  settleRestore,
  type PendingRestore,
  type RestoreStatus,
} from "./drive-restore";
import type { RestoreKey } from "./restore-key";
import { success, warn } from "./haptics";
import { resetAvatarCaches } from "./avatars";
import { clearLinkPreviewCaches } from "./link-preview-client";
import { clearFeedCache } from "./feed-cache";
import { resetCustomEmojiPaletteForAccountChange } from "./custom-emoji-palette-store";
import { purgeMediaCache } from "./media";
import { translateCurrent } from "./i18n/locales";
import { decideUnlockKey } from "./offline";
import { clearPendingNotifications } from "./notification-pending";
import { clearNativeAllNotifications } from "./reply-confirmation";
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
import { disableSms } from "./sms";
import { signInError, type SignInStep } from "./sign-in";
import {
  isEncryptedStorageMode,
  isLegacyStorageError,
} from "./storage-mode";
import {
  clearSession,
  loadServerUrl,
  readSeenRestore,
  readSession,
  saveServerUrl,
  writeSeenRestore,
  writeSession,
  type StoredSession,
} from "./settings";
import {
  BIO_PROMPT_TIMEOUT_MS,
  RESTORE_DEADLINE_MS,
  RESTORE_NETWORK_PRECHECK_TIMEOUT_MS,
  advanceEpoch,
  createPrefetchScope,
  decideRestoreFailure,
  epochIsCurrent,
  gatherBootAuth,
  resultWithin,
  settleWithin,
  type PrefetchedValue,
  type PrefetchScope,
} from "./startup";

import type { ProfileUser } from "./profile-name";

export type { AuthStatus };

export interface RestoreStart {
  backupId: string;
  /** From `prepareRestoreKey`; its key belongs to `auth` from now on. */
  key: RestoreKey;
  replaceExisting: boolean;
  /** The last restore known before this one. */
  previousId: string | null;
}

interface AuthContextValue {
  status: AuthStatus;
  user: ProfileUser | null;
  serverUrl: string | null;
  storageMode: "encrypted" | null;
  /** Secret needed to unlock the vault: the account password or a PIN. */
  kekSource: KekSource | null;
  /** Device-local PIN / biometric unlock, null until the keystore is read. */
  quickUnlock: QuickUnlockState | null;
  restoreError: string | null;
  /** A session is on this device, so its cache can be opened without the server. */
  hasStoredSession: boolean;
  /** Base64 DEK for the current session. Kept in a ref-like closure. */
  sessionToken: string | null;
  /**
   * The vault was opened locally while the server was unreachable, so the
   * per-session server unlock has not been confirmed yet. Cleared on reconnect.
   */
  serverCheckPending: boolean;
  signIn: (
    username: string,
    password: string,
    onStep?: (step: SignInStep) => void,
  ) => Promise<void>;
  registerAccount: (input: {
    username: string;
    password: string;
    pin?: string;
  }) => Promise<void>;
  unlock: (pin: string) => Promise<void>;
  unlockWithQuickPin: (pin: string) => Promise<void>;
  unlockWithQuickBio: () => Promise<void>;
  enableQuickPin: (pin: string) => Promise<void>;
  enableQuickBio: () => Promise<void>;
  /** Change the account password or, for vaults that have one, the vault PIN. */
  changeSecret: (
    kind: "password" | "pin",
    current: string,
    next: string,
  ) => Promise<void>;
  /** Save the name other people see (null clears it); returns what was kept. */
  changeDisplayName: (name: string | null) => Promise<string | null>;
  /** Take over a display name that changed on another device. */
  adoptDisplayName: (userId: string, name: string | null) => void;
  /** Keep the sealed DEK so the next launch needs no prompt. */
  enableQuickDevice: () => Promise<void>;
  disableQuickUnlock: (kind: "pin" | "bio" | "device") => Promise<void>;
  refreshQuickUnlock: () => Promise<void>;
  /** Send a restore from Google Drive and remember what it will change. */
  startRestore: (input: RestoreStart) => Promise<RestoreStatus | null>;
  /** Bring this device in line with the server's last restore. */
  settleWithRestore: (restore: RestoreStatus | null) => Promise<void>;
  /** A restore started here has not reached the messages yet. */
  restorePending: boolean;
  /** Grows when the account's data was replaced; lists load again. */
  dataEpoch: number;
  /** The restore brought another key, so quick PIN and biometrics are gone. */
  quickUnlockReset: boolean;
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

/**
 * Ask the optional `expo-network` module whether the OS already knows there is
 * no route. Absent module, a timeout or an unknown answer means "maybe online"
 * so the request gets its normal (short) restore deadline instead.
 */
async function deviceNetworkIsOffline(): Promise<boolean> {
  try {
    const network = await import("./update-network-state");
    const outcome = await resultWithin(
      network.refreshUpdateNetwork(),
      RESTORE_NETWORK_PRECHECK_TIMEOUT_MS,
    );
    return outcome.status === "done" && outcome.value === "offline";
  } catch {
    return false;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("booting");
  const [user, setUser] = useState<ProfileUser | null>(null);
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [kekSource, setKekSource] = useState<KekSource | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [hasStoredSession, setHasStoredSession] = useState(false);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [quickUnlock, setQuickUnlock] = useState<QuickUnlockState | null>(null);
  const [serverCheckPending, setServerCheckPending] = useState(false);
  const [restorePending, setRestorePending] = useState(false);
  const [dataEpoch, setDataEpoch] = useState(0);
  const [quickUnlockReset, setQuickUnlockReset] = useState(false);

  const sessionRef = useRef<StoredSession | null>(null);
  const dekRef = useRef<Uint8Array | null>(null);
  const statusRef = useRef<AuthStatus>("booting");
  const mountedRef = useRef(true);
  /** The restored account's key, in memory until its messages are here. */
  const restoreDekRef = useRef<Uint8Array | null>(null);
  const restoreStartingRef = useRef(false);
  /** A lock was ignored during a restore and has to be checked afterwards. */
  const ignoredLockRef = useRef(false);
  const settleQueueRef = useRef<Promise<void>>(Promise.resolve());
  const serverCheckPendingRef = useRef(false);
  const serverCheckInFlightRef = useRef(false);
  /** Suppresses the global 401 sign-out while `/auth/unlock` itself answers. */
  const unlockCallInFlightRef = useRef(0);
  /**
   * Bumped whenever an unlock starts. A lock in flight captures the value it
   * began in and may only apply its later effects while it is still current.
   */
  const lifecycleEpoch = useRef(0);
  /** A late restore may not overwrite a newer one (or a retry). */
  const restoreToken = useRef(0);
  /**
   * The DEK prefetch slot of the current restore generation. Timeout, unmount
   * and a newer restore dispose it immediately so a plaintext key is not kept
   * alive while `/auth/session` or the keystore read is still hanging.
   */
  const restorePrefetch = useRef<PrefetchScope<Uint8Array | null> | null>(
    null,
  );

  const setAuthStatus = useCallback((next: AuthStatus) => {
    statusRef.current = next;
    if (mountedRef.current) setStatus(next);
  }, []);

  const markServerCheckPending = useCallback((next: boolean) => {
    serverCheckPendingRef.current = next;
    if (mountedRef.current) setServerCheckPending(next);
  }, []);

  /**
   * Send a DEK to `/auth/unlock` without letting its 401 (a wrong key) trip
   * the global session-expiry handler, which would sign the user out instead
   * of letting the unlock surface handle the rejection.
   */
  const unlockOnServer = useCallback(async (dek: Uint8Array) => {
    unlockCallInFlightRef.current += 1;
    try {
      await api.unlock(bytesToBase64(dek));
    } finally {
      unlockCallInFlightRef.current = Math.max(
        0,
        unlockCallInFlightRef.current - 1,
      );
    }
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

  /**
   * Sensitive, account-scoped caches that must never cross a logout, account
   * switch or server change: cached link previews and downloaded media.
   */
  const clearSensitiveCaches = useCallback(() => {
    clearLinkPreviewCaches();
    resetCustomEmojiPaletteForAccountChange();
    resetAvatarCaches();
    void clearFeedCache().catch(() => undefined);
    void purgeMediaCache().catch(() => undefined);
  }, []);

  /**
   * Persisted notification threads, pending push payloads and shown banners
   * belong to the signed-in account and must not survive a logout, account
   * switch, server change or restored-account data replacement. Never called
   * on a plain boot restore of the same session: pending payloads are meant
   * to seed that launch.
   */
  const clearNotificationState = useCallback(() => {
    clearNativeAllNotifications();
    void clearPendingNotifications().catch(() => undefined);
  }, []);

  const adoptSession = useCallback(
    (session: StoredSession, nextStatus: AuthStatus) => {
      const previous = sessionRef.current;
      if (
        !previous ||
        previous.token !== session.token ||
        previous.user.id !== session.user.id ||
        previous.serverUrl !== session.serverUrl
      ) {
        clearSensitiveCaches();
      }
      if (
        previous &&
        (previous.token !== session.token ||
          previous.user.id !== session.user.id ||
          previous.serverUrl !== session.serverUrl)
      ) {
        clearNotificationState();
      }
      sessionRef.current = session;
      setRestorePending(Boolean(session.pendingRestore));
      setApiToken(session.token);
      setSessionToken(session.token);
      setUser(session.user);
      setAuthStatus(nextStatus);
      void writeSession(session);
    },
    [clearNotificationState, clearSensitiveCaches, setAuthStatus],
  );

  const dropSession = useCallback(() => {
    sessionRef.current = null;
    zeroize(dekRef.current, restoreDekRef.current);
    dekRef.current = null;
    restoreDekRef.current = null;
    ignoredLockRef.current = false;
    setRestorePending(false);
    setQuickUnlockReset(false);
    serverCheckPendingRef.current = false;
    if (mountedRef.current) setServerCheckPending(false);
    setApiToken(null);
    setSessionToken(null);
    setUser(null);
    setKekSource(null);
    setHasStoredSession(false);
    clearSensitiveCaches();
    clearNotificationState();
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
  }, [clearNotificationState, clearSensitiveCaches]);

  const lockLocally = useCallback(() => {
    zeroize(dekRef.current, restoreDekRef.current);
    dekRef.current = null;
    restoreDekRef.current = null;
    serverCheckPendingRef.current = false;
    if (mountedRef.current) setServerCheckPending(false);
    purgeMessageCache();
    setAuthStatus("locked");
  }, [setAuthStatus]);

  /* ---------------------------------------------- restore from Google Drive */

  const rememberRestore = useCallback((pending: PendingRestore | null) => {
    const session = sessionRef.current;
    setRestorePending(pending !== null);
    if (!session) return Promise.resolve();
    const { pendingRestore: _previous, ...rest } = session;
    const next = pending ? { ...rest, pendingRestore: pending } : rest;
    sessionRef.current = next;
    return writeSession(next).catch(() => undefined);
  }, []);

  /**
   * The server answers "locked" for a moment while it swaps the data. If the
   * vault really is locked, that shows as soon as the restore ends.
   */
  const ignoresLock = useCallback(() => {
    if (!sessionRef.current?.pendingRestore) return false;
    ignoredLockRef.current = true;
    return true;
  }, []);

  /** Swap the old key for the one that opens the restored data. */
  const adoptRestoredVault = useCallback(
    async (vault: Extract<Vault, { mode: "encrypted" }>) => {
      const session = sessionRef.current;
      if (!session) return;
      const sameKey =
        hasEncryptedVault(session.vault) &&
        session.vault.verifier_b64 === vault.verifier_b64;
      const before = sameKey
        ? null
        : await readQuickUnlockState().catch(() => null);
      if (!sameKey) {
        // Before the new vault is stored: a start interrupted in between must
        // not find saved copies of the old key next to it.
        await Promise.all([
          disableQuickPinStore().catch(() => undefined),
          forgetQuickDevice().catch(() => undefined),
        ]);
        // After the PIN: both rewrite the same stored settings.
        await disableQuickBioStore().catch(() => undefined);
      }
      if (sessionRef.current?.token !== session.token) return;
      // Taken only now: a lock meanwhile has overwritten and dropped it.
      const dek = restoreDekRef.current;
      restoreDekRef.current = null;
      sessionRef.current = { ...sessionRef.current, vault };
      setKekSource(vaultKekSource(vault));
      if (!sameKey) {
        zeroize(dekRef.current);
        dekRef.current = dek;
      } else {
        zeroize(dek);
      }
      await writeSession(sessionRef.current).catch(() => undefined);
      if (sameKey) return;
      if (dek && dekRef.current === dek) await rememberDevice(dek);
      await refreshQuickUnlock();
      if (before?.pin || before?.bio) setQuickUnlockReset(true);
    },
    [refreshQuickUnlock, rememberDevice],
  );

  const settleWithRestore = useCallback(
    (restore: RestoreStatus | null): Promise<void> => {
      const run = async () => {
        const session = sessionRef.current;
        if (!session || restoreStartingRef.current) return;
        const userId = session.user.id;
        const seen = await readSeenRestore(userId);
        const pending = sessionRef.current?.pendingRestore ?? null;
        if (sessionRef.current?.token !== session.token) return;
        if (restoreStartingRef.current) return;
        const result = settleRestore(restore, pending, seen);
        if (result.kind === "none") return;
        if (result.kind === "adopt" && restore) {
          if (result.vault) await adoptRestoredVault(result.vault);
          clearSensitiveCaches();
          clearNotificationState();
          await runAccountReset(userId);
          // Last: an interrupted takeover starts over on the next launch.
          await writeSeenRestore(userId, restore.id);
        } else {
          zeroize(restoreDekRef.current);
          restoreDekRef.current = null;
        }
        if (sessionRef.current?.token !== session.token) return;
        await rememberRestore(null);
        if (result.kind === "adopt") setDataEpoch((value) => value + 1);
        if (!ignoredLockRef.current) return;
        ignoredLockRef.current = false;
        const snapshot = await api.session().catch(() => null);
        if (snapshot?.locked && statusRef.current === "unlocked") lockLocally();
      };
      settleQueueRef.current = settleQueueRef.current.then(run, run);
      return settleQueueRef.current;
    },
    [
      adoptRestoredVault,
      clearNotificationState,
      clearSensitiveCaches,
      lockLocally,
      rememberRestore,
    ],
  );

  /** Before the stored vault is used: it may be the one from before. */
  const settlePendingRestore = useCallback(async () => {
    if (!sessionRef.current?.pendingRestore) return;
    try {
      await settleWithRestore(await api.driveRestoreStatus());
    } catch {
      // Offline or signed out; the caller finds out by itself.
    }
  }, [settleWithRestore]);

  const startRestore = useCallback(
    async (input: RestoreStart): Promise<RestoreStatus | null> => {
      const session = sessionRef.current;
      const { dek, vault } = input.key;
      if (!session) {
        zeroize(dek);
        throw new Error(translateCurrent("auth.signInFirst"));
      }
      const pending: PendingRestore = {
        user_id: session.user.id,
        backup_id: input.backupId,
        restore_id: null,
        previous_id: input.previousId,
        vault,
      };
      const isOurs = () => sessionRef.current?.pendingRestore === pending;
      restoreStartingRef.current = true;
      setQuickUnlockReset(false);
      zeroize(restoreDekRef.current);
      // A copy: the caller overwrites the key it handed over.
      restoreDekRef.current = dek.slice();
      try {
        // Stored first: the server may act on a request whose reply is lost.
        await rememberRestore(pending);
        const restore = await api.driveRestoreStart({
          backup_id: input.backupId,
          dek_b64: bytesToBase64(dek),
          vault,
          replace_existing: input.replaceExisting,
        });
        if (isOurs()) {
          await rememberRestore({ ...pending, restore_id: restore?.id ?? null });
        }
        return restore;
      } catch (error) {
        const code =
          error && typeof error === "object" && "status" in error
            ? Number((error as { status: unknown }).status)
            : 0;
        if (code >= 400 && code < 500 && isOurs()) {
          zeroize(restoreDekRef.current);
          restoreDekRef.current = null;
          await rememberRestore(null);
        }
        throw error;
      } finally {
        zeroize(dek);
        restoreStartingRef.current = false;
      }
    },
    [rememberRestore],
  );

  /* --------------------------------------------------------------- restore */

  /**
   * Open what the device already holds without the server. Only an encrypted
   * account with its wrapped vault qualifies; a legacy plain session is
   * refused in place without opening or wiping it. Encrypted sessions prefer
   * the OS-sealed device key; without it they land on the local unlock screen,
   * which verifies password, vault PIN, quick PIN or biometrics offline and
   * keeps `serverCheckPending` until `/auth/unlock` can be confirmed on
   * reconnect.
   */
  const enterOfflineSession = useCallback(
    async (): Promise<"opened" | "no-session" | "no-vault" | "legacy"> => {
      const session = sessionRef.current;
      if (!session) return "no-session";
      setRestoreError(null);
      if (!isEncryptedStorageMode(session.user.storage_mode)) return "legacy";
      if (!hasEncryptedVault(session.vault)) {
        return session.vault ? "legacy" : "no-vault";
      }
      setKekSource(vaultKekSource(session.vault));
      const auto = await openQuickDevice(
        session.user.username,
        session.vault,
      ).catch(() => null);
      if (sessionRef.current !== session) {
        if (auto) zeroize(auto);
        return "opened";
      }
      if (!auto) {
        setAuthStatus("locked");
        return "opened";
      }
      lifecycleEpoch.current = advanceEpoch(lifecycleEpoch.current);
      zeroize(dekRef.current);
      dekRef.current = auto;
      markServerCheckPending(true);
      setAuthStatus("unlocked");
      return "opened";
    },
    [markServerCheckPending, setAuthStatus],
  );

  const restore = useCallback(async () => {
    const token = ++restoreToken.current;
    const current = () => restoreToken.current === token;
    const apply = (next: AuthStatus) => {
      if (current()) setAuthStatus(next);
    };
    // Invalidate the previous generation's prefetch first: its pending key is
    // ours no longer, so it must be zeroized now rather than on late resume.
    restorePrefetch.current?.dispose();
    const scope = createPrefetchScope<Uint8Array | null>();
    restorePrefetch.current = scope;
    const releaseScope = () => {
      if (restorePrefetch.current === scope) restorePrefetch.current = null;
      scope.dispose();
    };

    // A resume while locked should not flash the boot screen; a cold start and
    // a retry from the failure screen should.
    if (statusRef.current !== "locked") setAuthStatus("booting");
    setRestoreError(null);

    const work = (async () => {
      let prefetchedKey: PrefetchedValue<Uint8Array | null> | null = null;
      try {
        // The keystore, SQLite URL and SecureStore session are independent:
        // read all three at once instead of stacking their native RTTs.
        const { configured, stored } = await gatherBootAuth({
          refreshQuickUnlock,
          loadServerUrl,
          readSession,
        });
        if (!current()) return;
        if (!configured) {
          apply("needs_setup");
          return;
        }
        setServerUrl(configured);
        setApiBaseUrl(configured);

        if (!stored) {
          apply("signed_out");
          return;
        }

        // A legacy unencrypted session or vault is refused in place. Do not
        // open it, and do not delete or rewrite the stored session either.
        if (
          !isEncryptedStorageMode(stored.user.storage_mode) ||
          Boolean(stored.vault && !hasEncryptedVault(stored.vault))
        ) {
          sessionRef.current = null;
          setRestoreError(translateCurrent("auth.plainMigrationRequired"));
          apply("restore_failed");
          return;
        }

        setHasStoredSession(true);
        sessionRef.current = stored;
        setApiToken(stored.token);
        setSessionToken(stored.token);
        setUser(stored.user);

        // The sealed DEK is in SecureStore and does not depend on the session
        // RTT. Read it in parallel with `/auth/session`; it is only consumed
        // after the server confirms the session and still-zeroed on every
        // early return. No stale key can open the vault because unlockOnServer
        // still has to accept it.
        const vault = stored.vault;
        if (hasEncryptedVault(vault)) {
          prefetchedKey = scope.start(
            () => openQuickDevice(stored.user.username, vault),
            (key) => {
              if (key) zeroize(key);
            },
          );
        }

        // Skip a doomed `/auth/session` wait when the OS already knows the
        // device is offline; otherwise the short restore deadline bounds it.
        const knownOffline =
          getConnectivity().state === "offline" ||
          (await deviceNetworkIsOffline());
        if (!current()) {
          prefetchedKey?.dispose();
          return;
        }
        if (knownOffline) {
          reportNetworkFailure({ status: 0, code: "network_error" });
          throw Object.assign(
            new Error(translateCurrent("auth.serverUnreachableDetail")),
            { status: 0, code: "network_error" },
          );
        }

        const snapshot = await api.session();
        if (!current()) {
          prefetchedKey?.dispose();
          return;
        }
        if (!isEncryptedStorageMode(snapshot.user.storage_mode)) {
          prefetchedKey?.dispose();
          setApiToken(null);
          setSessionToken(null);
          sessionRef.current = null;
          setHasStoredSession(false);
          setUser(null);
          setRestoreError(translateCurrent("auth.plainMigrationRequired"));
          apply("restore_failed");
          return;
        }
        const merged: StoredSession = {
          ...stored,
          user: snapshot.user,
          serverUrl: configured,
        };
        sessionRef.current = merged;
        setUser(snapshot.user);
        await writeSession(merged).catch(() => undefined);
        if (merged.pendingRestore) {
          setRestorePending(true);
          await settlePendingRestore();
          if (!current()) {
            prefetchedKey?.dispose();
            return;
          }
          if (sessionRef.current?.vault !== merged.vault) {
            // The messages were replaced while the app was closed: the saved
            // key belongs to the old ones.
            prefetchedKey?.dispose();
            prefetchedKey = null;
          }
        }

        if (!hasEncryptedVault(stored.vault)) {
          prefetchedKey?.dispose();
          dropSession();
          setRestoreError(translateCurrent("auth.sessionNoVault"));
          apply("signed_out");
          return;
        }
        setKekSource(vaultKekSource(stored.vault));

        // Automatic unlock: the DEK was sealed by the OS keystore on the last
        // successful unlock. The server still has to accept it, so a key that
        // went stale (sign-out elsewhere, new vault) lands on the unlock screen.
        if (prefetchedKey) await prefetchedKey.promise;
        if (!current()) {
          prefetchedKey?.dispose();
          return;
        }
        const auto = prefetchedKey?.take() ?? null;
        if (auto) {
          try {
            // This is an unlock too: a lock in flight must not apply after it.
            lifecycleEpoch.current = advanceEpoch(lifecycleEpoch.current);
            await unlockOnServer(auto);
            if (!current()) {
              zeroize(auto);
              return;
            }
            markServerCheckPending(false);
            dekRef.current = auto;
            apply("unlocked");
            return;
          } catch (error) {
            if (decideUnlockKey(error) === "keep") {
              // Offline: the key matches this vault locally, so open now and
              // confirm with the server once a request gets through again.
              if (!current()) {
                zeroize(auto);
                return;
              }
              markServerCheckPending(true);
              dekRef.current = auto;
              apply("unlocked");
              return;
            }
            zeroize(auto);
          }
        }
        apply("locked");
      } catch (error) {
        prefetchedKey?.dispose();
        if (!current()) return;
        if (isLegacyStorageError(error)) {
          setApiToken(null);
          setSessionToken(null);
          sessionRef.current = null;
          setHasStoredSession(false);
          setUser(null);
          setRestoreError(translateCurrent("auth.plainMigrationRequired"));
          apply("restore_failed");
          return;
        }
        const code =
          error && typeof error === "object" && "status" in error
            ? Number((error as { status: unknown }).status)
            : -1;
        if (code === 401) {
          dropSession();
          apply("signed_out");
          return;
        }
        const storedSession = sessionRef.current;
        const decision = decideRestoreFailure({
          hasStoredSession: Boolean(storedSession),
          storageMode: storedSession?.user.storage_mode ?? null,
          hasEncryptedVault: storedSession
            ? hasEncryptedVault(storedSession.vault)
            : false,
          networkOnline: code >= 100 && code < 500,
          timedOut: false,
          authRejected: code >= 400 && code < 500,
        });
        if (decision === "continue-offline") {
          // The shared client already flips connectivity for transport/5xx
          // failures; make sure the offline banner is up for any other path.
          reportNetworkFailure(error);
          if (getConnectivity().state !== "offline") {
            reportNetworkFailure({ status: 0, code: "network_error" });
          }
          const opened = await enterOfflineSession();
          if (opened === "opened") return;
          if (opened === "legacy") {
            setRestoreError(translateCurrent("auth.plainMigrationRequired"));
            apply("restore_failed");
            return;
          }
          if (opened === "no-vault") {
            dropSession();
            apply("signed_out");
            return;
          }
        }
        setRestoreError(translateCurrent("auth.serverUnreachableDetail"));
        apply("restore_failed");
      } finally {
        // Every return path releases this generation's slot. The holder is
        // either disposed already or "taken" (safe no-op), and a late-arriving
        // value from a disposed load is zeroized by prefetchValue.
        releaseScope();
      }
    })();

    const outcome = await settleWithin(work, RESTORE_DEADLINE_MS);
    if (outcome === "timeout") {
      // Zeroize any prefetched DEK right now instead of keeping it alive until
      // `/auth/session` (or a hung keystore read) settles. Only this restore
      // may invalidate its own generation; a newer restore already owns the
      // slot and its token.
      const stillCurrent = current();
      releaseScope();
      if (stillCurrent) {
        // Invalidate the slow work so it cannot overwrite this screen if it
        // happens to finish later.
        restoreToken.current = advanceEpoch(restoreToken.current);
        const storedSession = sessionRef.current;
        const decision = decideRestoreFailure({
          hasStoredSession: Boolean(storedSession),
          storageMode: storedSession?.user.storage_mode ?? null,
          hasEncryptedVault: storedSession
            ? hasEncryptedVault(storedSession.vault)
            : false,
          networkOnline: true,
          timedOut: true,
          authRejected: false,
        });
        if (decision === "continue-offline") {
          reportNetworkFailure({ status: 0, code: "timeout" });
          const opened = await enterOfflineSession();
          if (opened === "opened") return;
        }
        setRestoreError(translateCurrent("auth.deviceKeyNoAnswer"));
        setAuthStatus("restore_failed");
      }
    }
  }, [
    dropSession,
    enterOfflineSession,
    markServerCheckPending,
    refreshQuickUnlock,
    setAuthStatus,
    settlePendingRestore,
    unlockOnServer,
  ]);

  useEffect(() => {
    mountedRef.current = true;
    void restore();
    return () => {
      mountedRef.current = false;
      // Invalidate the in-flight restore and zeroize its prefetch now; the
      // scope disposes a late-arriving key as soon as it resolves.
      restoreToken.current = advanceEpoch(restoreToken.current);
      restorePrefetch.current?.dispose();
      restorePrefetch.current = null;
      zeroize(dekRef.current);
      dekRef.current = null;
    };
  }, [restore]);

  /* --------------------------------------------------- global 401 / 423 */

  useEffect(() => {
    setApiStatusHandlers({
      onUnauthorized: () => {
        if (unlockCallInFlightRef.current > 0) return;
        if (statusRef.current === "booting" || statusRef.current === "signed_out") {
          return;
        }
        // The session is already gone, so the revoke may fail; the native SMS
        // state is still wiped in teardown's finally.
        void disableSms().catch(() => undefined);
        dropSession();
        setAuthStatus("signed_out");
      },
      onLocked: () => {
        if (statusRef.current !== "unlocked" || ignoresLock()) return;
        lockLocally();
        warn();
      },
    });
    return () => setApiStatusHandlers({ onUnauthorized: null, onLocked: null });
  }, [dropSession, ignoresLock, lockLocally, setAuthStatus]);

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
        throw new Error(translateCurrent("auth.chooseServerFirst"));
      }
      setApiBaseUrl(origin);
      let response: LoginResponse;
      try {
        response = await api.login({
          username: username.trim(),
          password,
        });
      } catch (cause) {
        if (isLegacyStorageError(cause)) {
          setApiToken(null);
          throw new Error(translateCurrent("auth.plainMigrationRequired"));
        }
        throw cause;
      }

      if (!response.user || typeof response.user.username !== "string") {
        throw new Error(translateCurrent("auth.unexpectedResponse"));
      }
      if (!isEncryptedStorageMode(response.user.storage_mode)) {
        setApiToken(null);
        throw new Error(translateCurrent("auth.plainMigrationRequired"));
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

      if (!hasEncryptedVault(response.vault)) {
        setApiToken(null);
        throw new Error(translateCurrent("auth.encryptedNoVault"));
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
        let unlockError: unknown = null;
        try {
          await unlockOnServer(dek);
        } catch (cause) {
          unlockError = cause;
        }
        const decision = decideUnlockKey(unlockError);
        if (decision === "zeroize") {
          zeroize(dek);
          // The login was valid and its token already authorized this
          // request, so keep the session in the locked state: the user
          // lands on the unlock screen with a working token and can retry
          // there, exactly like a stored-but-locked session after
          // restore(). The error is still reported to the login screen.
          adoptSession(session, "locked");
          throw signInError(unlockError, "server");
        }
        zeroize(dekRef.current);
        dekRef.current = dek;
        markServerCheckPending(decision === "keep");
        adoptSession(session, "unlocked");
        await rememberDevice(dek);
        if (decision === "unlock") {
          void refreshVaultCost(session, password, dek);
        }
      } else {
        // A vault wrapped with a separate PIN needs that PIN, which the
        // account password cannot supply.
        adoptSession(session, "locked");
      }
      success();
    },
    [
      adoptSession,
      markServerCheckPending,
      refreshVaultCost,
      rememberDevice,
      serverUrl,
      setAuthStatus,
      unlockOnServer,
    ],
  );

  const registerAccount = useCallback(
    async (input: {
      username: string;
      password: string;
      pin?: string;
    }) => {
      const origin = serverUrl ?? (await loadServerUrl());
      if (!origin) {
        setAuthStatus("needs_setup");
        throw new Error(translateCurrent("auth.chooseServerFirst"));
      }
      setApiBaseUrl(origin);

      const username = input.username.trim();
      let dek: Uint8Array | null = null;

      try {
        const usePin = Boolean(input.pin);
        if (usePin && input.pin && !pinMeetsMinimum(input.pin)) {
          throw new Error(translateCurrent("auth.vaultPinMin"));
        }
        const secret = usePin && input.pin ? input.pin : input.password;
        const created = await createVault(
          username,
          secret,
          undefined,
          usePin ? "pin" : "password",
        );
        const vault: EncryptedVault = created.vault;
        dek = created.dek;
        setKekSource(usePin ? "pin" : "password");

        const response = await api.register({
          username,
          password: input.password,
          storage_mode: "encrypted",
          vault,
        });
        if (!isEncryptedStorageMode(response.user.storage_mode)) {
          throw new Error(translateCurrent("auth.plainMigrationRequired"));
        }

        const session: StoredSession = {
          token: response.token,
          user: response.user,
          vault,
          serverUrl: origin,
        };
        setRestoreError(null);
        setServerUrl(origin);
        adoptSession(session, "locked");

        if (dek) {
          await unlockOnServer(dek);
          markServerCheckPending(false);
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
    [adoptSession, markServerCheckPending, serverUrl, setAuthStatus, unlockOnServer],
  );

  /** Send a DEK the keystore just released; the server verifies it. */
  const unlockWithCachedDek = useCallback(
    async (dek: Uint8Array) => {
      if (!sessionRef.current) {
        zeroize(dek);
        throw new Error(translateCurrent("auth.signInFirst"));
      }
      // An unlock is starting: a lock that is still awaiting the keystore or
      // the server must not apply its results after this point.
      lifecycleEpoch.current = advanceEpoch(lifecycleEpoch.current);
      // Known offline: the key is verified locally, so open now and confirm
      // with the server once a request gets through again.
      let decision: ReturnType<typeof decideUnlockKey> = "keep";
      if (getConnectivity().state !== "offline") {
        let unlockError: unknown = null;
        try {
          await unlockOnServer(dek);
        } catch (error) {
          unlockError = error;
        }
        decision = decideUnlockKey(unlockError);
      }
      if (decision === "zeroize") {
        zeroize(dek);
        throw new VaultUnlockError(
          "wrong_pin",
          translateCurrent("auth.savedKeyRejected"),
        );
      }
      markServerCheckPending(decision === "keep");
      zeroize(dekRef.current);
      dekRef.current = dek;
      setAuthStatus("unlocked");
      void rememberDevice(dek);
      success();
    },
    [markServerCheckPending, rememberDevice, setAuthStatus, unlockOnServer],
  );

  const unlockWithQuickPin = useCallback(
    async (pin: string) => {
      await settlePendingRestore();
      const session = sessionRef.current;
      if (!session) throw new Error(translateCurrent("auth.signInFirst"));
      if (!isEncryptedStorageMode(session.user.storage_mode)) {
        throw new Error(translateCurrent("auth.plainMigrationRequired"));
      }
      if (!hasEncryptedVault(session.vault)) {
        throw new Error(translateCurrent("auth.signInFirst"));
      }
      try {
        const dek = await openQuickPin(session.user.username, session.vault, pin);
        await unlockWithCachedDek(dek);
      } finally {
        // Wrong attempts and a wipe are reflected in the label right away.
        await refreshQuickUnlock();
      }
    },
    [refreshQuickUnlock, settlePendingRestore, unlockWithCachedDek],
  );

  const unlockWithQuickBio = useCallback(
    async () => {
      await settlePendingRestore();
      const session = sessionRef.current;
      if (!session) throw new Error(translateCurrent("auth.signInFirst"));
      if (!isEncryptedStorageMode(session.user.storage_mode)) {
        throw new Error(translateCurrent("auth.plainMigrationRequired"));
      }
      if (!hasEncryptedVault(session.vault)) {
        throw new Error(translateCurrent("auth.signInFirst"));
      }
      try {
        const prompt = openQuickBio(session.user.username, session.vault);
        const outcome = await resultWithin(prompt, BIO_PROMPT_TIMEOUT_MS);
        if (outcome.status === "timeout") {
          // The native prompt may still settle later; never keep its key.
          void prompt.then(
            (late) => zeroize(late),
            () => undefined,
          );
          throw new QuickUnlockError(
            "timeout",
            translateCurrent("auth.deviceUnlockTimeout"),
          );
        }
        await unlockWithCachedDek(outcome.value);
      } finally {
        await refreshQuickUnlock();
      }
    },
    [refreshQuickUnlock, settlePendingRestore, unlockWithCachedDek],
  );

  const currentDek = useCallback(() => {
    const dek = dekRef.current;
    if (!dek) throw new QuickUnlockError("missing", translateCurrent("auth.unlockVaultFirst"));
    return dek;
  }, []);

  const enableQuickPin = useCallback(
    async (pin: string) => {
      const session = sessionRef.current;
      if (!session) throw new Error(translateCurrent("auth.signInFirst"));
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
      await settlePendingRestore();
      const session = sessionRef.current;
      if (!session) throw new Error(translateCurrent("auth.signInFirst"));
      if (
        !isEncryptedStorageMode(session.user.storage_mode) ||
        (session.vault && !hasEncryptedVault(session.vault))
      ) {
        throw new Error(translateCurrent("auth.plainMigrationRequired"));
      }
      const vault = session.vault;
      if (!hasEncryptedVault(vault)) {
        throw new Error(translateCurrent("auth.encryptedNoVault"));
      }

      // An unlock is starting: a lock in flight may no longer apply.
      lifecycleEpoch.current = advanceEpoch(lifecycleEpoch.current);
      const dek = await unlockVault(vault, pin, session.user.username);
      let unlockError: unknown = null;
      let decision: ReturnType<typeof decideUnlockKey> = "keep";
      if (getConnectivity().state !== "offline") {
        try {
          await unlockOnServer(dek);
        } catch (error) {
          unlockError = error;
        }
        decision = decideUnlockKey(unlockError);
      }
      if (decision === "zeroize") {
        zeroize(dek);
        throw new VaultUnlockError(
          "wrong_pin",
          unlockError instanceof Error
            ? translateCurrent("auth.serverKeyRejectedPin")
            : translateCurrent("auth.serverKeyRejected"),
        );
      }

      zeroize(dekRef.current);
      dekRef.current = dek;
      markServerCheckPending(decision === "keep");
      setAuthStatus("unlocked");
      void rememberDevice(dek);
      if (decision === "unlock") {
        void refreshVaultCost(session, pin, dek);
      }
      success();
    },
    [
      markServerCheckPending,
      refreshVaultCost,
      rememberDevice,
      setAuthStatus,
      settlePendingRestore,
      unlockOnServer,
    ],
  );

  const adoptDisplayName = useCallback((userId: string, name: string | null) => {
    const session = sessionRef.current;
    if (!session || session.user.id !== userId) return;
    const current: ProfileUser = session.user;
    if (current.display_name === name) return;
    const next: ProfileUser = { ...current, display_name: name };
    const updated: StoredSession = { ...session, user: next };
    sessionRef.current = updated;
    setUser(next);
    void writeSession(updated);
  }, []);

  const changeDisplayName = useCallback(
    async (name: string | null) => {
      const response = await api.updateProfile(name);
      const saved: ProfileUser = response.user;
      const kept = saved.display_name ?? null;
      adoptDisplayName(saved.id, kept);
      return kept;
    },
    [adoptDisplayName],
  );

  const changeSecret = useCallback(
    async (kind: "password" | "pin", current: string, next: string) => {
      const session = sessionRef.current;
      if (!session) throw new Error(translateCurrent("auth.signInFirst"));
      const vault = session.vault;
      const wrapsVault =
        hasEncryptedVault(vault) && vaultKekSource(vault) === kind;
      const moved = wrapsVault
        ? await changeVaultSecret(vault, current, next, session.user.username)
        : undefined;
      if (kind === "password") {
        await api.changePassword({
          current_password: current,
          new_password: next,
          ...(moved ? { vault: moved } : {}),
        });
      } else {
        if (!moved) throw new Error(translateCurrent("auth.unlockVaultFirst"));
        await api.replaceVault(moved);
      }
      const live = sessionRef.current;
      if (!moved || !live || live.token !== session.token) return;
      sessionRef.current = { ...live, vault: moved };
      await writeSession(sessionRef.current);
    },
    [],
  );

  /**
   * Confirm a locally-opened vault with the server once connectivity returns.
   * A transport failure leaves the key and pending flag in place; any server
   * rejection (wrong key) locks and drops the key material.
   */
  const confirmPendingServerUnlock = useCallback(async () => {
    if (
      !serverCheckPendingRef.current ||
      serverCheckInFlightRef.current ||
      !sessionRef.current ||
      !dekRef.current
    ) {
      return;
    }
    const dek = dekRef.current;
    const epoch = lifecycleEpoch.current;
    serverCheckInFlightRef.current = true;
    try {
      await unlockOnServer(dek);
      if (!epochIsCurrent(epoch, lifecycleEpoch.current)) return;
      markServerCheckPending(false);
    } catch (error) {
      if (!epochIsCurrent(epoch, lifecycleEpoch.current)) return;
      if (decideUnlockKey(error) === "keep") return;
      markServerCheckPending(false);
      lifecycleEpoch.current = advanceEpoch(lifecycleEpoch.current);
      zeroize(dek);
      if (dekRef.current === dek) dekRef.current = null;
      void forgetQuickDevice().catch(() => undefined);
      lockLocally();
    } finally {
      serverCheckInFlightRef.current = false;
    }
  }, [lockLocally, markServerCheckPending, unlockOnServer]);

  useEffect(() => {
    if (!serverCheckPending) return;
    if (getConnectivity().state === "online") {
      void confirmPendingServerUnlock();
    }
    return subscribeConnectivity(() => {
      if (getConnectivity().state !== "online") return;
      void confirmPendingServerUnlock();
    });
  }, [confirmPendingServerUnlock, serverCheckPending]);

  const lock = useCallback(async () => {
    const epoch = lifecycleEpoch.current;
    const current = () => epochIsCurrent(epoch, lifecycleEpoch.current);
    lockLocally();
    // "Lock" means ask next time, so drop the saved key. The automatic
    // unlock setting stays on for the unlock after this one.
    await forgetQuickDevice().catch(() => undefined);
    // An unlock that started while the keystore was busy owns the state now:
    // do not refresh over it, and never call api.lock behind its back.
    if (!current()) return;
    await refreshQuickUnlock();
    if (!current()) return;
    try {
      await api.lock();
    } catch {
      // The local lock already happened. The server will drop its key on idle.
    }
  }, [lockLocally, refreshQuickUnlock]);

  const lockFromServer = useCallback(() => {
    if (statusRef.current === "unlocked" && !ignoresLock()) lockLocally();
  }, [ignoresLock, lockLocally]);

  const logout = useCallback(async () => {
    // Revoke the SMS gateway while this session still exists, then wipe the
    // phone's native SMS state; the phone must not keep uploading or sending
    // for an account that is signed out.
    await disableSms().catch(() => undefined);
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
    clearLinkPreviewCaches();
    void clearFeedCache().catch(() => undefined);
    await purgeMediaCache().catch(() => undefined);
    setRestoreError(null);
    setAuthStatus("signed_out");
  }, [dropSession, lockLocally, setAuthStatus]);

  const retryRestore = useCallback(async () => {
    await restore();
  }, [restore]);

  /**
   * Enter the app on the stored session when the server is unreachable.
   *
   * An encrypted account opens locally when the device key can verify the
   * vault; the server check stays pending until a request gets through again.
   * Only when nothing local can open it does it fall back to the locked unlock
   * screen, where password/PIN/biometric unlock works locally and is confirmed
   * with the server on reconnect. A legacy plain session is refused without
   * being opened or wiped.
   */
  const continueOffline = useCallback(async () => {
    const result = await enterOfflineSession();
    if (result === "no-session") {
      setRestoreError(null);
      setAuthStatus("signed_out");
      return;
    }
    if (result === "legacy") {
      setRestoreError(translateCurrent("auth.plainMigrationRequired"));
      setAuthStatus("restore_failed");
      return;
    }
    if (result === "no-vault") {
      dropSession();
      setAuthStatus("signed_out");
    }
  }, [dropSession, enterOfflineSession, setAuthStatus]);

  const changeServer = useCallback(
    async (rawUrl: string) => {
      // The old server owns the SMS registration; revoke it before the URL
      // (and then the session) changes.
      await disableSms().catch(() => undefined);
      const normalized = await saveServerUrl(rawUrl);
      setApiBaseUrl(normalized);
      setServerUrl(normalized);
      if (sessionRef.current) {
        lockLocally();
        dropSession();
        clearQueryCache();
      }
      clearSensitiveCaches();
      clearNotificationState();
      setRestoreError(null);
      setAuthStatus("signed_out");
    },
    [
      clearNotificationState,
      clearSensitiveCaches,
      dropSession,
      lockLocally,
      setAuthStatus,
    ],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      serverUrl,
      storageMode: isEncryptedStorageMode(user?.storage_mode) ? "encrypted" : null,
      kekSource,
      quickUnlock,
      restoreError,
      hasStoredSession,
      sessionToken,
      serverCheckPending,
      signIn,
      registerAccount,
      unlock,
      unlockWithQuickPin,
      unlockWithQuickBio,
      enableQuickPin,
      enableQuickBio,
      changeSecret,
      changeDisplayName,
      adoptDisplayName,
      enableQuickDevice,
      disableQuickUnlock,
      refreshQuickUnlock,
      startRestore,
      settleWithRestore,
      restorePending,
      dataEpoch,
      quickUnlockReset,
      lock,
      lockFromServer,
      logout,
      retryRestore,
      continueOffline,
      changeServer,
    }),
    [
      changeServer,
      startRestore,
      settleWithRestore,
      restorePending,
      dataEpoch,
      quickUnlockReset,
      continueOffline,
      disableQuickUnlock,
      enableQuickBio,
      changeSecret,
      changeDisplayName,
      adoptDisplayName,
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
      serverCheckPending,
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
