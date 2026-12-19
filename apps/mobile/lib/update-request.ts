/**
 * A tiny request bus from Settings (or another screen) to the root UpdateGate.
 *
 * Settings knows why an update failed and has the server URL, but it does not
 * own the download/progress/installer screen. Posting a request here lets the
 * already-mounted UpdateGate fetch `latest.json` and show the same APK
 * download-and-install flow instead of sending the person to a browser.
 * Requests made before the gate subscribes are kept until it mounts.
 */
import type { UpdateFailureStage } from "./update-install";

export interface ApkInstallRequest {
  stage: UpdateFailureStage;
  reason: string;
  /** The server whose `/downloads/latest.json` should be used. */
  serverUrl?: string | null;
  /** False when the request is an ordinary update offer, not a failure. */
  prefixStage?: boolean;
}

type Listener = (request: ApkInstallRequest) => void;

const listeners = new Set<Listener>();
let pending: ApkInstallRequest | null = null;

export function requestApkInstall(request: ApkInstallRequest): void {
  if (listeners.size === 0) {
    pending = request;
    return;
  }
  for (const listener of Array.from(listeners)) {
    listener(request);
  }
}

export function subscribeApkInstallRequests(listener: Listener): () => void {
  listeners.add(listener);
  if (pending !== null) {
    const next = pending;
    pending = null;
    listener(next);
  }
  return () => {
    listeners.delete(listener);
  };
}
