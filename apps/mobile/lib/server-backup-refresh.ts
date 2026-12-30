//Co-created by ai DeepSeek V4.1 Flash 1214

/**
 * One tiny refresh bus for the server-backup status. The forced gate, the
 * settings page and Drive actions each own their fetch; a move/delete/Drive
 * connect or finished archive asks every mounted consumer to ask again.
 */
type Listener = () => void;

const listeners = new Set<Listener>();

export function subscribeServerBackupRefresh(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function requestServerBackupRefresh(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // A failing consumer must not block the others.
    }
  }
}

/** Test helper: drop every subscriber between cases. */
export function resetServerBackupRefreshListeners(): void {
  listeners.clear();
}
