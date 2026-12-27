import { useSyncExternalStore } from "react";

import { outboxCounts } from "./outbox";
import {
  getOutboxSnapshot,
  subscribeOutboxSnapshot,
} from "./outbox-runtime";

/** Reactive outbox entries + derived counts for the banner and screens. */
export function useOutbox(): {
  entries: ReturnType<typeof getOutboxSnapshot>["entries"];
  loaded: boolean;
  counts: ReturnType<typeof outboxCounts>;
} {
  const snapshot = useSyncExternalStore(
    subscribeOutboxSnapshot,
    getOutboxSnapshot,
    getOutboxSnapshot,
  );
  return {
    entries: snapshot.entries,
    loaded: snapshot.loaded,
    counts: outboxCounts(snapshot.entries),
  };
}
