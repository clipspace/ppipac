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
import type { Chat } from "@ppipac/contracts";

import { useAuth } from "@/components/providers";
import { useRealtime } from "@/components/realtime-provider";
import {
  isStaleAccountUpdate,
  mergeAccountsByFreshness,
} from "@/lib/whatsapp-status";
import { api, isApiError } from "@/lib/api";
import {
  isAccountStatus,
  isSourceId,
  chatAccountId,
  chatSourceId,
  type AccountStatus,
  type BridgeAccount,
  type Capabilities,
  type SourceDefinition,
  type SourceId,
} from "@/lib/beta";
import {
  LOCAL_DIRECT_CAPABILITIES,
  resolveCapabilities,
  resolveChatCapabilities,
  SOURCE_LABELS,
} from "@/lib/capabilities";
import { FALLBACK_SOURCES, mergeSourceDefinitions } from "@/lib/sources";
import type { RealtimeEvent } from "@/lib/ws";

interface ConnectionsContextValue {
  sources: SourceDefinition[];
  accounts: BridgeAccount[];
  loading: boolean;
  error: string | null;
  /** `GET /sources` answered. */
  sourcesAvailable: boolean;
  /** `GET /accounts` answered. */
  accountsAvailable: boolean;
  refresh: () => Promise<void>;
  sourceById: (source: SourceId) => SourceDefinition;
  accountsForSource: (source: SourceId) => BridgeAccount[];
  accountById: (id: string | null | undefined) => BridgeAccount | null;
  accountForChat: (chat: Chat | null) => BridgeAccount | null;
  capabilitiesFor: (
    source: SourceId,
    accountId?: string | null,
  ) => Capabilities;
  capabilitiesForChat: (chat: Chat | null) => Capabilities;
  upsertAccount: (account: BridgeAccount) => void;
  removeAccount: (id: string) => void;
}

const ConnectionsContext = createContext<ConnectionsContextValue | null>(null);

export function useConnections(): ConnectionsContextValue {
  const value = useContext(ConnectionsContext);
  if (!value) {
    throw new Error("useConnections must be used inside ConnectionsProvider");
  }
  return value;
}

function optionalError(error: unknown): boolean {
  return (
    isApiError(error) &&
    ([404, 405, 501].includes(error.status) ||
      error.code === "not_implemented" ||
      error.code === "unsupported_capability")
  );
}

function readableError(error: unknown): string {
  if (isApiError(error)) {
    if ([401, 423].includes(error.status)) return "";
    return error.displayMessage;
  }
  if (error instanceof Error) return error.message;
  return "The source list could not be read.";
}

function normalizeAccountStatus(value: unknown): AccountStatus | null {
  if (isAccountStatus(value)) return value;
  if (value === true) return "connected";
  if (value === false) return "disconnected";
  return null;
}

function updatedAtOf(data: unknown): string | null {
  const record =
    data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  if (!record) return null;
  if (typeof record.updated_at === "string") return record.updated_at;
  if (typeof record.updatedAt === "string") return record.updatedAt;
  return null;
}

export function ConnectionsProvider({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const { subscribe } = useRealtime();
  const enabled = status === "unlocked";

  const [sources, setSources] = useState<SourceDefinition[]>(FALLBACK_SOURCES);
  const [accounts, setAccounts] = useState<BridgeAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sourcesAvailable, setSourcesAvailable] = useState(false);
  const [accountsAvailable, setAccountsAvailable] = useState(false);
  const requestSeqRef = useRef(0);

  const refresh = useCallback(async () => {
    const requestSeq = ++requestSeqRef.current;
    if (!enabled) {
      // Locked/signed-out tabs must not keep the previous account's bridges
      // (names, phones, status) in memory or show them to the next login.
      setSources(FALLBACK_SOURCES);
      setAccounts([]);
      setSourcesAvailable(false);
      setAccountsAvailable(false);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const [sourceResult, accountResult] = await Promise.allSettled([
      api.listSources(),
      api.listAccounts(),
    ]);
    if (requestSeqRef.current !== requestSeq) return;

    let nextError: string | null = null;
    let sourceOk = false;
    let accountOk = false;

    if (sourceResult.status === "fulfilled") {
      sourceOk = true;
      setSources(mergeSourceDefinitions(sourceResult.value));
    } else if (!optionalError(sourceResult.reason)) {
      nextError = readableError(sourceResult.reason) || nextError;
    }

    if (accountResult.status === "fulfilled") {
      accountOk = true;
      setAccounts((current) =>
        mergeAccountsByFreshness(current, accountResult.value),
      );
    } else if (!optionalError(accountResult.reason)) {
      nextError = readableError(accountResult.reason) || nextError;
    }

    setSourcesAvailable(sourceOk);
    setAccountsAvailable(accountOk);
    setError(nextError);
    setLoading(false);
  }, [enabled]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Reconnect after a WebSocket reconnect or when the browser comes back
  // online so status is not stale after an offline start.
  const { readyCount } = useRealtime();
  useEffect(() => {
    if (readyCount <= 1) return;
    void refresh();
  }, [readyCount, refresh]);

  useEffect(() => {
    if (!enabled) return;
    const onOnline = () => {
      void refresh();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [enabled, refresh]);

  const upsertAccount = useCallback((account: BridgeAccount) => {
    setAccounts((current) => {
      const index = current.findIndex((entry) => entry.id === account.id);
      if (index === -1) return [...current, account];
      if (isStaleAccountUpdate(current[index], account)) return current;
      const next = [...current];
      next[index] = { ...current[index], ...account };
      return next;
    });
  }, []);

  const removeAccount = useCallback((id: string) => {
    setAccounts((current) => current.filter((entry) => entry.id !== id));
  }, []);

  useEffect(() => {
    return subscribe((event: RealtimeEvent) => {
      if (event.type === "account.updated") {
        const data = event.data;
        if (data.account) {
          upsertAccount(data.account);
          return;
        }
        if (!data.account_id) return;
        const statusValue = normalizeAccountStatus(data.status);
        const eventUpdatedAt = updatedAtOf(data);
        setAccounts((current) =>
          current.map((entry) => {
            if (entry.id !== data.account_id) return entry;
            const next = {
              ...entry,
              status: statusValue ?? entry.status,
              last_error:
                data.last_error === undefined ? entry.last_error : data.last_error,
              display_name: data.display_name ?? entry.display_name,
              source: isSourceId(data.source) ? data.source : entry.source,
            };
            if (eventUpdatedAt) {
              if (
                isStaleAccountUpdate(entry, {
                  ...next,
                  updated_at: eventUpdatedAt,
                })
              ) {
                return entry;
              }
              next.updated_at = eventUpdatedAt;
            }
            return next;
          }),
        );
        return;
      }

      if (event.type === "connection") {
        const data = event.data;
        if (!data.account_id) return;
        const statusValue =
          normalizeAccountStatus(data.status) ??
          normalizeAccountStatus(data.connected);
        if (!statusValue && data.last_error === undefined) return;
        const eventUpdatedAt = updatedAtOf(data);
        const order = data as typeof data & {
          sequence?: number;
          seq?: number;
          revision?: number;
        };
        setAccounts((current) =>
          current.map((entry) => {
            if (entry.id !== data.account_id) return entry;
            if (
              isStaleAccountUpdate(entry, {
                status: statusValue ?? entry.status,
                last_error:
                  data.last_error === undefined
                    ? entry.last_error
                    : data.last_error,
                ...(eventUpdatedAt ? { updated_at: eventUpdatedAt } : {}),
                ...(order.sequence !== undefined
                  ? { sequence: order.sequence }
                  : {}),
                ...(order.seq !== undefined ? { seq: order.seq } : {}),
                ...(order.revision !== undefined
                  ? { revision: order.revision }
                  : {}),
              })
            ) {
              return entry;
            }
            return {
              ...entry,
              status: statusValue ?? entry.status,
              last_error:
                data.last_error === undefined ? entry.last_error : data.last_error,
              ...(eventUpdatedAt ? { updated_at: eventUpdatedAt } : {}),
            };
          }),
        );
      }
    });
  }, [subscribe, upsertAccount]);

  const sourceById = useCallback(
    (source: SourceId): SourceDefinition =>
      sources.find((entry) => entry.id === source) ??
      FALLBACK_SOURCES.find((entry) => entry.id === source) ??
      FALLBACK_SOURCES[0]!,
    [sources],
  );

  const accountsForSource = useCallback(
    (source: SourceId) => accounts.filter((account) => account.source === source),
    [accounts],
  );

  const accountById = useCallback(
    (id: string | null | undefined) =>
      id ? accounts.find((account) => account.id === id) ?? null : null,
    [accounts],
  );

  const accountForChat = useCallback(
    (chat: Chat | null) => {
      if (!chat) return null;
      const direct = accountById(chatAccountId(chat));
      if (direct) return direct;
      const source = chatSourceId(chat);
      const candidates = accounts.filter((account) => account.source === source);
      return candidates.length === 1 ? candidates[0]! : null;
    },
    [accountById, accounts],
  );

  const capabilitiesFor = useCallback(
    (source: SourceId, accountId?: string | null) =>
      resolveCapabilities(source, accountById(accountId), sourceById(source)),
    [accountById, sourceById],
  );

  const capabilitiesForChat = useCallback(
    (chat: Chat | null) => {
      const source = chat ? chatSourceId(chat) : "whatsapp";
      const definition = source === "local" ? null : sourceById(source);
      const capabilities = resolveChatCapabilities(
        source,
        accountForChat(chat),
        definition,
      );
      // A 1:1 ppipac room mirrors receipts, edits, deletes, reactions, typing
      // and photos into the other account's own vault; the lobby has no single
      // peer and stays text-only.
      if (source === "local" && chat?.kind === "direct") {
        return { ...LOCAL_DIRECT_CAPABILITIES };
      }
      return capabilities;
    },
    [accountForChat, sourceById],
  );

  const value = useMemo<ConnectionsContextValue>(
    () => ({
      sources,
      accounts,
      loading,
      error,
      sourcesAvailable,
      accountsAvailable,
      refresh,
      sourceById,
      accountsForSource,
      accountById,
      accountForChat,
      capabilitiesFor,
      capabilitiesForChat,
      upsertAccount,
      removeAccount,
    }),
    [
      sources,
      accounts,
      loading,
      error,
      sourcesAvailable,
      accountsAvailable,
      refresh,
      sourceById,
      accountsForSource,
      accountById,
      accountForChat,
      capabilitiesFor,
      capabilitiesForChat,
      upsertAccount,
      removeAccount,
    ],
  );

  return (
    <ConnectionsContext.Provider value={value}>
      {children}
    </ConnectionsContext.Provider>
  );
}

/** Used by the source rail when a chat predates the source field. */
export function sourceLabelFor(source: SourceId): string {
  return SOURCE_LABELS[source];
}
