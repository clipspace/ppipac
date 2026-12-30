/**
 * Cold-start and resume arithmetic, kept free of React Native so it can run in
 * Node tests.
 *
 * The app used to wait forever on two promises it does not control: the fonts
 * and the query cache at boot, and the keystore/server during restore(). One
 * that never settled left the window blank with no deadline. These helpers put
 * a bound on both, and guard the auth lifecycle against stale async results.
 */

import type { AuthStatus } from "./auth-route";

/** How long a cold start may wait for fonts and the query cache. */
export const BOOT_DEADLINE_MS = 4_000;

/** How long restore() may sit on the server or the device keystore. */
export const RESTORE_DEADLINE_MS = 6_000;

/** How long the optional `expo-network` pre-check may delay the restore. */
export const RESTORE_NETWORK_PRECHECK_TIMEOUT_MS = 1_000;

/** How long the OS biometric prompt may hold the quick-unlock read. */
export const BIO_PROMPT_TIMEOUT_MS = 20_000;

/** Copy painted by the root window while boot is still pending. */
export const BOOT_FALLBACK_TEXT = "Opening the workspace…";

export interface BootSignals {
  cacheReady: boolean;
  fontsLoaded: boolean;
  fontError: boolean;
  /** The boot deadline passed; stop waiting and show something. */
  timedOut: boolean;
}

export interface BootDecision {
  /** Render the app tree. */
  ready: boolean;
}

/**
 * Whether the window may render yet.
 *
 * There is no font flag in the result: the theme's font tokens are baked into
 * `StyleSheet.create` tables at module load, so switching them after boot
 * would not repaint anything. React Native already falls back to the platform
 * font for a family that never loaded, so rendering is the whole fallback.
 */
export function resolveBoot(signals: BootSignals): BootDecision {
  const fontsSettled = signals.fontsLoaded || signals.fontError;
  if (signals.cacheReady && fontsSettled) return { ready: true };
  if (signals.timedOut) {
    // Render anyway: a late cache can still hydrate, and unloaded fonts fall
    // back to the platform default instead of taking the whole window down.
    return { ready: true };
  }
  return { ready: false };
}

export interface BootSurface extends BootDecision {
  /** What the root layout paints while `ready` is false; never empty. */
  fallback: string | null;
}

/**
 * Boot decision plus the fallback copy for the native window. The root layout
 * used to return null while boot was pending; on an Activity re-creation the
 * one-shot splash was already spent, so null left a bare window until fonts
 * and cache settled.
 */
export function resolveBootSurface(signals: BootSignals): BootSurface {
  const decision = resolveBoot(signals);
  return decision.ready
    ? { ready: true, fallback: null }
    : { ready: false, fallback: BOOT_FALLBACK_TEXT };
}

export type SettleResult = "done" | "timeout";

/**
 * Wait for `work`, but not longer than `ms`. The work is not cancelled (it may
 * still finish and update a cache); the caller just stops blocking on it.
 */
export async function settleWithin(
  work: Promise<unknown>,
  ms: number,
): Promise<SettleResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<SettleResult>((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  try {
    return await Promise.race([
      // A rejection still means the work settled; the caller handles errors.
      work.then(
        () => "done" as const,
        () => "done" as const,
      ),
      deadline,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export type TimedResult<T> =
  | { status: "done"; value: T }
  | { status: "timeout" };

/**
 * Like `settleWithin`, but carries the value and lets a rejection propagate.
 * Used where a native prompt can park a promise forever and the caller needs
 * to clean up its busy state and any key that arrives late.
 */
export async function resultWithin<T>(
  work: Promise<T>,
  ms: number,
): Promise<TimedResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<TimedResult<T>>((resolve) => {
    timer = setTimeout(() => resolve({ status: "timeout" }), ms);
  });
  try {
    return await Promise.race([
      work.then((value) => ({ status: "done" as const, value })),
      deadline,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* --------------------------------------------------------- auth lifecycle */

/**
 * A monotonically increasing epoch for the auth lifecycle.
 *
 * A long-running action captures the epoch it started in. When it finishes it
 * may only apply its result if the epoch is still the same, i.e. no unlock
 * started in the meantime. Without this a slow lock() could call api.lock()
 * and forget the device key after the user had already unlocked again.
 */
export function advanceEpoch(epoch: number): number {
  return epoch + 1;
}

export function epochIsCurrent(startedAt: number, current: number): boolean {
  return startedAt === current;
}

/**
 * Coming back to the app retries only a restore that failed.
 *
 * `locked`, `signed_out` and `needs_setup` are settled states with a screen of
 * their own: retrying there flips auth to `booting`, unmounts the form (a
 * typed password is lost) and can land a locked user in `restore_failed` after
 * the 10 s deadline. `unlocked` has nothing to restore, and `booting` is
 * already a retry in flight.
 */
export function shouldRetryRestoreOnActive(status: AuthStatus): boolean {
  return status === "restore_failed";
}

export type RestoreFailureOutcome = "continue-offline" | "gate";

export interface RestoreFailureInput {
  /** A stored session exists on this device. */
  hasStoredSession: boolean;
  /** Account storage mode of the stored session, when known. */
  storageMode: string | null;
  /** An encrypted account still has its wrapped vault on this device. */
  hasEncryptedVault: boolean;
  /**
   * The sealed device key is cached. Informational: without it an encrypted
   * account still opens the local unlock screen (password, vault PIN, quick
   * PIN/biometrics verify on this device).
   */
  hasDeviceKey?: boolean;
  /** The native pre-check or last snapshot still saw a route. */
  networkOnline: boolean;
  /** The restore deadline expired before `/auth/session` answered. */
  timedOut: boolean;
  /** The server answered and rejected the session (401 or other auth error). */
  authRejected: boolean;
}

/**
 * Decide what a failed `/auth/session` or an expired restore deadline means.
 *
 * A saved session is local data: plain accounts open straight into the cached
 * workspace, encrypted ones open with the cached device key or land on the
 * local unlock screen. A network failure, a 5xx outage or a slow/hung server
 * must not strand the person on a blocking gate. The gate stays only when
 * there is nothing local to open: first run/signed out, an auth rejection by
 * a reachable server, or an encrypted session whose vault is missing here.
 */
export function decideRestoreFailure(
  input: RestoreFailureInput,
): RestoreFailureOutcome {
  if (input.authRejected) return "gate";
  if (!input.hasStoredSession) return "gate";
  if (input.storageMode === "encrypted" && !input.hasEncryptedVault) {
    return "gate";
  }
  // Already-offline pre-check, timeout, transport error or 5xx all keep the
  // local session; `networkOnline`/`timedOut`/`hasDeviceKey` only describe
  // how we got here and which local unlock path will run next.
  return "continue-offline";
}

/* ---------------------------------------------------------- boot gathering */

export interface BootAuthReaders<C, S> {
  refreshQuickUnlock: () => Promise<unknown>;
  loadServerUrl: () => Promise<C>;
  readSession: () => Promise<S>;
}

/**
 * Run the three independent local boot reads at once instead of one after the
 * other. Quick-unlock status, the configured server URL and the stored session
 * live in separate stores (SecureStore / SQLite), so no read depends on
 * another's result. The caller still decides what to do with the values only
 * after all have settled and the restore token is still current.
 *
 * The URL and session readers are defensive: a failure reads as absent, as it
 * did before. A quick-unlock failure still propagates so the caller's restore
 * error path stays exactly the same.
 */
export async function gatherBootAuth<C, S>(readers: BootAuthReaders<C, S>): Promise<{
  configured: C | null;
  stored: S | null;
}> {
  const [, configured, stored] = await Promise.all([
    readers.refreshQuickUnlock(),
    readers.loadServerUrl().catch(() => null),
    readers.readSession().catch(() => null),
  ]);
  return { configured, stored };
}

export interface PrefetchedValue<T> {
  /** Resolves when the load settled (never rejects). */
  promise: Promise<void>;
  /** Use the value once. Call after awaiting `promise`. */
  take: () => T | undefined;
  /** Abandon the value; a late resolution is disposed immediately. */
  dispose: () => void;
}

/**
 * Start loading a value that may turn out not to be needed (e.g. the OS
 * keystore DEK while the session check is still in flight). Whoever owns the
 * value must `dispose()` on every early return; a promise that resolves after
 * disposal is handed straight to `dispose` so a secret is never stranded.
 */
export function prefetchValue<T>(
  load: () => Promise<T>,
  dispose: (value: T) => void,
): PrefetchedValue<T> {
  let state: "pending" | "ready" | "taken" | "disposed" = "pending";
  let value: T | undefined;
  const promise = load().then(
    (result) => {
      if (state === "pending") {
        value = result;
        state = "ready";
        return;
      }
      // Disposed or already taken before the load settled: never leak it.
      dispose(result);
    },
    () => {
      // Failure is the same as "no value"; the caller falls back to locked.
    },
  );
  return {
    promise,
    take: () => {
      if (state === "ready") {
        state = "taken";
        const result = value;
        value = undefined;
        return result;
      }
      if (state === "pending") {
        state = "taken";
      }
      return undefined;
    },
    dispose: () => {
      if (state === "ready" && value !== undefined) {
        dispose(value);
        value = undefined;
      }
      state = "disposed";
    },
  };
}

export interface PrefetchScope<T> {
  /** Start the scope's prefetch, disposing any previous one first. */
  start: (
    load: () => Promise<T>,
    dispose: (value: T) => void,
  ) => PrefetchedValue<T>;
  /**
   * Abandon whatever the scope holds now. A ready value is zeroized
   * immediately; a pending load is marked disposed so its late result is
   * zeroized on arrival. Safe to call after the caller took the value.
   */
  dispose: () => void;
}

/**
 * A restore generation's DEK prefetch slot. Unlike calling dispose only after
 * `work` resumes, a timeout/unmount can zeroize the key right away even while
 * `/auth/session` or the keystore read is still hanging, and a value that
 * resolves later is disposed on arrival.
 */
export function createPrefetchScope<T>(): PrefetchScope<T> {
  let active: PrefetchedValue<T> | null = null;
  return {
    start(load, dispose) {
      active?.dispose();
      active = prefetchValue(load, dispose);
      return active;
    },
    dispose() {
      active?.dispose();
      active = null;
    },
  };
}
