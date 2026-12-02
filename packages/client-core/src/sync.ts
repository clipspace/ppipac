/** Tiny, store-agnostic helpers for TanStack Query caches. */

/** Merge arrays by `id`, preserving current order and appending new items. */
export function mergeById<T extends { id: string }>(
  current: readonly T[],
  incoming: readonly T[],
): T[] {
  if (incoming.length === 0) return [...current];
  const byId = new Map<string, T>();
  for (const item of current) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()];
}

/** Apply a partial update to the message with the matching id. */
export function applyMessagePatch<T extends { id: string }>(
  messages: readonly T[],
  patch: { id: string } & Partial<T>,
): T[] {
  let changed = false;
  const next = messages.map((message) => {
    if (message.id !== patch.id) return message;
    changed = true;
    return { ...message, ...patch };
  });
  return changed ? next : [...messages];
}
