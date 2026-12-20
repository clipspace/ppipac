/**
 * Beta account/source queries and cache helpers.
 *
 * The query cache stores `{ accounts, supported }` and `{ sources, supported }`
 * so a 404 from an older server is remembered instead of retried on every
 * screen. Both are persisted for a cold launch; they contain no credentials.
 */

import { useQuery } from "@tanstack/react-query";

import { api, isUnsupported } from "./api";
import { normalizeAccounts, DEFAULT_SOURCES } from "./beta";
import { queryClient, queryKeys, useCachedData } from "./query";
import type { BridgeAccount, SourceInfo } from "./types";

export interface AccountsState {
  accounts: BridgeAccount[];
  supported: boolean;
}

export interface SourcesState {
  sources: SourceInfo[];
  supported: boolean;
}

/**
 * Normalize accounts read back from the persisted query cache. A cache written
 * by an older build can be missing `capabilities` (or camelCase fields); the
 * settings/experimental gate must never crash on that shape, and screens need
 * a complete BridgeAccount.
 */
export function normalizeAccountsState(state: AccountsState): AccountsState {
  const accounts = normalizeAccounts(state.accounts);
  return { accounts, supported: state.supported };
}

export function readAccountsState(): AccountsState {
  const cached = queryClient.getQueryData<AccountsState>(queryKeys.accounts);
  if (!cached) return { accounts: [], supported: true };
  return normalizeAccountsState(cached);
}

export function readAccounts(): BridgeAccount[] {
  return readAccountsState().accounts;
}

export function setAccountsCache(accounts: BridgeAccount[], supported = true): void {
  queryClient.setQueryData<AccountsState>(queryKeys.accounts, {
    accounts: normalizeAccounts(accounts),
    supported,
  });
}

export function upsertAccountCache(account: BridgeAccount): void {
  const current = readAccountsState();
  const index = current.accounts.findIndex((item) => item.id === account.id);
  const accounts =
    index === -1
      ? [...current.accounts, account]
      : current.accounts.map((item) => (item.id === account.id ? account : item));
  setAccountsCache(accounts, current.supported);
}

export function patchAccountCache(
  id: string,
  patch: Partial<BridgeAccount>,
): void {
  const current = readAccountsState();
  setAccountsCache(
    current.accounts.map((account) =>
      account.id === id ? { ...account, ...patch } : account,
    ),
    current.supported,
  );
}

export function removeAccountCache(id: string): void {
  const current = readAccountsState();
  setAccountsCache(
    current.accounts.filter((account) => account.id !== id),
    current.supported,
  );
}

export function readSourcesState(): SourcesState {
  return (
    queryClient.getQueryData<SourcesState>(queryKeys.sources) ?? {
      sources: DEFAULT_SOURCES,
      supported: true,
    }
  );
}

export function readSources(): SourceInfo[] {
  return readSourcesState().sources;
}

export function setSourcesCache(sources: SourceInfo[], supported = true): void {
  queryClient.setQueryData<SourcesState>(queryKeys.sources, { sources, supported });
}

export function useAccounts(): AccountsState & {
  loading: boolean;
  error: unknown;
  refetch: () => void;
} {
  const query = useQuery<AccountsState, unknown, AccountsState>({
    queryKey: queryKeys.accounts,
    queryFn: async () => {
      try {
        return { accounts: (await api.accounts()).accounts, supported: true };
      } catch (error) {
        if (isUnsupported(error)) return { accounts: [], supported: false };
        throw error;
      }
    },
    select: normalizeAccountsState,
    staleTime: 30_000,
    retry: false,
  });
  return {
    ...(query.data ?? readAccountsState()),
    loading: query.isPending,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}

export function useSources(): SourcesState & {
  loading: boolean;
  error: unknown;
} {
  const query = useQuery<SourcesState>({
    queryKey: queryKeys.sources,
    queryFn: async () => {
      try {
        return { sources: (await api.sources()).sources, supported: true };
      } catch (error) {
        if (isUnsupported(error)) {
          return { sources: DEFAULT_SOURCES, supported: false };
        }
        throw error;
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  return {
    ...(query.data ?? readSourcesState()),
    loading: query.isPending,
    error: query.error,
  };
}

/** Cached accounts for components that must not trigger a fetch (rows/sheets). */
export function useCachedAccounts(): AccountsState {
  const cached = useCachedData<AccountsState>(queryKeys.accounts);
  return cached ? normalizeAccountsState(cached) : readAccountsState();
}
