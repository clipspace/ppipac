/**
 * Where `auth` tells the rest of the app that the account's data was replaced
 * by a restore. A registry instead of imports: the stores it has to empty
 * (outbox, drafts, sync) depend on native modules and on `auth` themselves.
 */

type AccountReset = (userId: string) => Promise<void>;

let reset: AccountReset | null = null;

export function registerAccountReset(next: AccountReset): void {
  reset = next;
}

export async function runAccountReset(userId: string): Promise<void> {
  try {
    await reset?.(userId);
  } catch {
    // What could not be emptied is replaced by the next full load.
  }
}
