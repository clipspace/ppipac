"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import QRCode from "react-qr-code";

import { ConnectionGlyph } from "@/components/connection-state";
import { isExperimentalSource } from "@/lib/capabilities";
import { useConnections } from "@/components/connections-provider";
import { useControlRoom } from "@/components/control-room";
import { useRealtime } from "@/components/realtime-provider";
import { SourceGlyph } from "@/components/sources-glyph";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import {
  ExternalIcon,
  RetryIcon,
} from "@/components/ui/icons";
import { api, isApiError } from "@/lib/api";
import {
  accountNeedsStart,
  accountSecondaryLabel,
  accountStatusLabel,
  credentialFieldId,
  defaultSignInMode,
  fieldsForMode,
  initialCredentialValues,
  qrLoginCredentials,
  requiresRiskAcknowledgement,
  showsModeSelector,
  supportsBrowserLogin,
  supportsInteractiveLogin,
  supportsQrLogin,
  supportsUserMode,
  validateAccountDisplayName,
  validateAccountForm,
  type AccountFormErrors,
} from "@/lib/account-form";
import {
  applyQrStart,
  applyQrStatus,
  EMPTY_QR_FLOW,
  qrCountdown,
  qrKeepsPolling,
  qrSecondsLeft,
  type AccountQrFlow,
} from "@/lib/account-qr";
import {
  applyLoginResult,
  EMPTY_LOGIN_FLOW,
  loginAcceptsInput,
  loginRequestFor,
  snapchatVerifyRequest,
  type AccountLoginFlow,
} from "@/lib/account-login";
import type {
  AccountStatus,
  BridgeAccount,
  Capabilities,
  SignInMode,
  SourceDefinition,
} from "@/lib/beta";
import { isMockAccount } from "@/lib/beta";
import { useI18n } from "@/lib/i18n";
import {
  CAPABILITY_KEYS,
  CAPABILITY_LABELS,
  capabilityLimitations,
} from "@/lib/capabilities";
import { whatsappUiState } from "@/lib/whatsapp-status";

function errorMessage(error: unknown): string {
  if (isApiError(error)) return error.displayMessage;
  if (error instanceof Error) return error.message;
  return "That action did not complete.";
}

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

/** Service groups mirror the mobile Add-apps hierarchy, in source order. */
const SOURCE_GROUPS: {
  id: string;
  label: string;
  sources: readonly string[];
}[] = [
  {
    id: "messaging",
    label: "Messaging",
    sources: ["whatsapp", "telegram", "sms"],
  },
  {
    id: "teams",
    label: "Teams & communities",
    sources: ["discord", "slack", "matrix"],
  },
  {
    id: "social",
    label: "Social",
    sources: ["instagram", "facebook", "snapchat"],
  },
];

function groupSources(sources: SourceDefinition[]) {
  const seen = new Set<string>();
  const groups = SOURCE_GROUPS.map((group) => {
    const items = sources.filter((source) => group.sources.includes(source.id));
    for (const source of items) seen.add(source.id);
    return { id: group.id, label: group.label, sources: items };
  }).filter((group) => group.sources.length > 0);
  const rest = sources.filter((source) => !seen.has(source.id));
  if (rest.length > 0) {
    groups.push({ id: "other", label: "More", sources: rest });
  }
  return groups;
}

const STATUS_RANK: Record<AccountStatus, number> = {
  connected: 0,
  connecting: 1,
  reconnecting: 1,
  disconnected: 2,
  error: 3,
};

function worstAccountStatus(accounts: BridgeAccount[]): AccountStatus | null {
  let worst: AccountStatus | null = null;
  for (const account of accounts) {
    if (worst === null || STATUS_RANK[account.status] > STATUS_RANK[worst]) {
      worst = account.status;
    }
  }
  return worst;
}

type SourceStatus = AccountStatus | "pairing";

function sourceStatusFor(
  source: SourceDefinition,
  accounts: BridgeAccount[],
  bridgeStatus: ReturnType<typeof useRealtime>["bridgeStatus"],
): SourceStatus | null {
  const accountStatus = worstAccountStatus(accounts);
  if (accountStatus) return accountStatus;
  if (source.id !== "whatsapp") return null;
  switch (whatsappUiState(bridgeStatus)) {
    case "connected":
      return "connected";
    case "reconnecting":
      return "reconnecting";
    case "pairing":
      return "pairing";
    case "error":
      return "error";
    default:
      return null;
  }
}

function statusLabel(status: SourceStatus): string {
  if (status === "pairing") return "Pairing";
  return accountStatusLabel(status);
}

function StatusChip({
  status,
  className = "",
}: {
  status: SourceStatus;
  className?: string;
}) {
  const tone =
    status === "connected"
      ? "text-ink"
      : status === "error"
        ? "text-danger"
        : status === "pairing"
          ? "text-signal"
          : "text-moss";
  const glyphStatus: AccountStatus =
    status === "pairing" ? "connecting" : status;
  return (
    <span
      className={`inline-flex items-center gap-1.5 yord-micro ${tone} ${className}`}
    >
      <ConnectionGlyph status={glyphStatus} />
      <span>{statusLabel(status)}</span>
    </span>
  );
}

interface ConnectionsPanelProps {
  compact?: boolean;
}

export function ConnectionsPanel({ compact = false }: ConnectionsPanelProps) {
  const {
    sources,
    loading,
    error,
    sourcesAvailable,
    accountsAvailable,
    accountsForSource,
    refresh,
    upsertAccount,
    removeAccount,
  } = useConnections();
  const { openWhatsApp } = useControlRoom();
  const { bridgeStatus } = useRealtime();
  const { pushToast } = useToast();
  const { t } = useI18n();
  const [connectSource, setConnectSource] = useState<SourceDefinition | null>(null);
  const [renameAccount, setRenameAccount] = useState<BridgeAccount | null>(null);
  const [confirm, setConfirm] = useState<{
    kind: "delete" | "logout";
    account: BridgeAccount;
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canConnect = accountsAvailable;

  async function runAccountAction(
    account: BridgeAccount,
    action: "start" | "stop" | "logout",
  ) {
    setBusyId(account.id);
    setActionError(null);
    try {
      const next =
        action === "start"
          ? await api.startAccount(account.id)
          : action === "stop"
            ? await api.stopAccount(account.id)
            : await api.logoutAccount(account.id);
      if (next) upsertAccount(next);
      else await refresh();
      pushToast({
        message:
          action === "start"
            ? `${account.display_name} is starting.`
            : action === "stop"
              ? `${account.display_name} stopped.`
              : `${account.display_name} was logged out.`,
        tone: "success",
      });
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusyId(null);
    }
  }

  async function deleteAccount(account: BridgeAccount) {
    setBusyId(account.id);
    setActionError(null);
    try {
      await api.deleteAccount(account.id);
      removeAccount(account.id);
      pushToast({ message: `${account.display_name} removed.`, tone: "success" });
    } catch (cause) {
      setActionError(errorMessage(cause));
      throw cause;
    } finally {
      setBusyId(null);
    }
  }

  const groups = groupSources(sources);

  return (
    <div className={compact ? "space-y-4" : "space-y-6"}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <p className={compact ? "yord-meta" : "yord-body text-moss"}>
            Each source has its own bridge and its own limits. ppipac only shows
            actions the bridge advertises.
          </p>
          {!accountsAvailable && !loading ? (
            <p className="yord-notice yord-notice-signal">
              {sourcesAvailable
                ? "This server lists sources but does not expose account management yet. WhatsApp pairing still works."
                : "This server does not expose the multi-source account API yet. WhatsApp pairing still works."}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {!accountsAvailable ? (
            <Button variant="secondary" size="sm" onClick={openWhatsApp}>
              Open WhatsApp pairing
            </Button>
          ) : null}
          <Button
            variant="quiet"
            size="sm"
            onClick={() => void refresh()}
            disabled={loading}
            aria-busy={loading}
          >
            <RetryIcon className="h-4 w-4" />
            {loading ? "Reading…" : "Refresh"}
          </Button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="yord-notice yord-notice-danger">
          {error}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="yord-notice yord-notice-danger">
          {actionError}
        </p>
      ) : null}

      {loading && sources.length === 0 ? (
        <div className="space-y-3" aria-busy="true">
          <span className="sr-only" role="status" aria-live="polite">
            Loading sources…
          </span>
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className={
                compact
                  ? "flex items-start gap-3 py-3"
                  : "yord-panel flex items-start gap-3 p-4 sm:p-5"
              }
            >
              <span className="skeleton h-11 w-11 shrink-0 rounded-[var(--radius-card)] motion-reduce:animate-none" />
              <div className="min-w-0 flex-1 space-y-2">
                <span className="skeleton block h-4 w-1/3 motion-reduce:animate-none" />
                <span className="skeleton block h-3 w-4/5 motion-reduce:animate-none" />
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {!loading && sources.length === 0 ? (
        <p className="yord-notice yord-notice-plain">
          No sources are available from this server yet.
        </p>
      ) : null}

      {sources.length > 0 ? (
        <div className={compact ? "space-y-5" : "space-y-7"}>
          {groups.map((group) => (
            <section
              key={group.id}
              aria-labelledby={`source-group-${group.id}`}
              className="space-y-3"
            >
              <div className="flex items-baseline justify-between gap-3">
                <h2 id={`source-group-${group.id}`} className="yord-label">
                  {group.label}
                </h2>
                <span className="yord-micro shrink-0">
                  {group.sources.length}{" "}
                  {group.sources.length === 1 ? "service" : "services"}
                </span>
              </div>
              <div
                className={
                  compact
                    ? "divide-y divide-rule border-y border-rule"
                    : "grid items-start gap-4 lg:grid-cols-2"
                }
              >
                {group.sources.map((source) => {
                  const sourceAccounts = accountsForSource(source.id);
                  return (
                    <SourceCard
                      key={source.id}
                      source={source}
                      accounts={sourceAccounts}
                      compact={compact}
                      canConnect={canConnect}
                      busyId={busyId}
                      bridgeStatus={bridgeStatus}
                      onConnect={() => {
                        if (source.id === "whatsapp") openWhatsApp();
                        else setConnectSource(source);
                      }}
                      onStart={(account) =>
                        void runAccountAction(account, "start")
                      }
                      onStop={(account) =>
                        void runAccountAction(account, "stop")
                      }
                      onLogout={(account) =>
                        setConfirm({ kind: "logout", account })
                      }
                      onRename={(account) => setRenameAccount(account)}
                      onDelete={(account) =>
                        setConfirm({ kind: "delete", account })
                      }
                    />
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : null}

      <ConnectDialog
        source={connectSource}
        onClose={() => setConnectSource(null)}
        onCreated={(account) => {
          upsertAccount(account);
          setConnectSource(null);
          pushToast({
            message: `${account.display_name} connected. Credentials are stored encrypted and are not shown again.`,
            tone: "success",
          });
        }}
        onPending={(account) => {
          upsertAccount(account);
          void refresh();
        }}
        onLoginComplete={() => {
          void refresh();
          setConnectSource(null);
          pushToast({
            message: t("connections.login.connected"),
            tone: "success",
          });
        }}
        onLoginAbandoned={() => {
          void refresh();
          setConnectSource(null);
          pushToast({
            message: t("connections.login.abandoned"),
            tone: "info",
          });
        }}
      />

      <RenameDialog
        account={renameAccount}
        onClose={() => setRenameAccount(null)}
        onRenamed={(account) => {
          upsertAccount(account);
          setRenameAccount(null);
          pushToast({ message: "Account renamed.", tone: "success" });
        }}
      />

      <ConfirmDialog
        open={confirm?.kind === "logout"}
        onClose={() => setConfirm(null)}
        title="Log out this account?"
        description="The bridge stops and the network credentials should be revoked. Messages already synced stay on your server."
        confirmLabel="Log out account"
        tone="danger"
        onConfirm={async () => {
          if (!confirm) return;
          await runAccountAction(confirm.account, "logout");
          setConfirm(null);
        }}
      >
        <p className="yord-meta">
          {confirm?.account.display_name} will stop receiving new messages. You can
          start it again only after supplying credentials again. This is separate
          from logging out of ppipac itself.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirm?.kind === "delete"}
        onClose={() => setConfirm(null)}
        title="Remove this account?"
        description="The bridge stops and the server deletes the stored credentials, its conversations, and their attachments from this server. This cannot be undone."
        confirmLabel="Remove account"
        tone="danger"
        onConfirm={async () => {
          if (!confirm) return;
          try {
            await deleteAccount(confirm.account);
            setConfirm(null);
          } catch {
            // The panel already shows the specific error.
          }
        }}
      >
        <p className="yord-meta">
          Removing {confirm?.account.display_name} cannot be undone from the web
          client. The network may still hold data according to its own retention
          rules.
        </p>
      </ConfirmDialog>

      <p className="border-t border-rule pt-4 yord-micro">
        Credentials are sent once to your server, stored encrypted at rest, and
        never returned by the public API. A bridge receives them only while
        starting. Mock accounts are labelled wherever they appear.
        {!sourcesAvailable ? " The source list shown here is the client fallback." : ""}
      </p>
    </div>
  );
}

function SourceCard({
  source,
  accounts,
  compact,
  canConnect,
  busyId,
  bridgeStatus,
  onConnect,
  onStart,
  onStop,
  onLogout,
  onRename,
  onDelete,
}: {
  source: SourceDefinition;
  accounts: BridgeAccount[];
  compact: boolean;
  canConnect: boolean;
  busyId: string | null;
  bridgeStatus: ReturnType<typeof useRealtime>["bridgeStatus"];
  onConnect: () => void;
  onStart: (account: BridgeAccount) => void;
  onStop: (account: BridgeAccount) => void;
  onLogout: (account: BridgeAccount) => void;
  onRename: (account: BridgeAccount) => void;
  onDelete: (account: BridgeAccount) => void;
}) {
  const { t } = useI18n();
  const status = sourceStatusFor(source, accounts, bridgeStatus);
  const experimental = isExperimentalSource(source.id);
  const hasAccounts = accounts.length > 0;
  const connectDisabled = !canConnect && source.id !== "whatsapp";

  return (
    <section
      aria-labelledby={`source-${source.id}`}
      className={
        compact
          ? "min-w-0 py-4"
          : "yord-panel flex min-w-0 flex-col gap-3 p-4 sm:p-5"
      }
    >
      <div className="flex items-start gap-3">
        <SourceGlyph
          source={source.id}
          size={compact ? 40 : 48}
          connected={hasAccounts || (source.id === "whatsapp" && status === "connected")}
          status={status}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              id={`source-${source.id}`}
              className="text-[17px] leading-[22px] font-semibold text-ink"
            >
              {source.label}
            </h3>
            {experimental ? (
              <span className="rounded-[6px] border border-rule px-1.5 py-0.5 yord-micro">
                {t("connections.experimental")}
              </span>
            ) : null}
          </div>
          <p
            className={`mt-1 max-w-prose text-moss ${
              compact ? "yord-micro" : "yord-meta"
            }`}
          >
            {source.description}
          </p>
          {source.docs_url ? (
            <a
              href={source.docs_url}
              target="_blank"
              rel="noreferrer noopener"
              className={`mt-0.5 inline-flex min-h-11 items-center gap-1 yord-micro text-moss underline decoration-edge underline-offset-4 transition-colors hover:text-ink ${FOCUS_RING}`}
            >
              Setup documentation
              <ExternalIcon className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {source.id === "sms" ? (
            <span className="yord-micro text-moss">Managed on your phone</span>
          ) : status ? (
            <>
              <StatusChip status={status} />
              {accounts.length > 1 ? (
                <span className="yord-micro">{accounts.length} accounts</span>
              ) : null}
            </>
          ) : (
            <span className="yord-micro text-moss">Not connected</span>
          )}
        </div>

        {source.id === "sms" ? null : (
          <Button
            variant="secondary"
            size="sm"
            disabled={connectDisabled}
            title={
              !connectDisabled
                ? undefined
                : "This server does not expose account management yet."
            }
            onClick={onConnect}
            className="max-sm:w-full sm:w-auto"
          >
            {source.id === "whatsapp"
              ? hasAccounts
                ? "Pair another device"
                : "Pair WhatsApp"
              : hasAccounts
                ? `Add ${source.label} account`
                : `Connect ${source.label}`}
          </Button>
        )}
      </div>

      <div>
        {accounts.length === 0 ? (
          <p className="yord-meta">
            {source.id === "sms" ? (
              "Text-only SMS is managed by your server's phone gateway. Pair a phone in the mobile app."
            ) : (
              <>
                No account connected.
                {source.id === "whatsapp"
                  ? " Pairing uses a QR code and is available even on older servers."
                  : ""}
              </>
            )}
          </p>
        ) : (
          <ul className="divide-y divide-rule border-t border-rule">
            {accounts.map((account) => (
              <AccountRow
                key={account.id}
                account={account}
                busy={busyId === account.id}
                onStart={() => onStart(account)}
                onStop={() => onStop(account)}
                onLogout={() => onLogout(account)}
                onRename={() => onRename(account)}
                onDelete={() => onDelete(account)}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function AccountRow({
  account,
  busy,
  onStart,
  onStop,
  onLogout,
  onRename,
  onDelete,
}: {
  account: BridgeAccount;
  busy: boolean;
  onStart: () => void;
  onStop: () => void;
  onLogout: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const mock = isMockAccount(account);
  const restarts = !accountNeedsStart(account);
  return (
    <li className="py-4">
      <div className="flex items-start gap-3">
        <SourceGlyph
          source={account.source}
          size={36}
          connected
          status={account.status}
          className="mt-0.5"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 break-words text-ui font-medium text-ink">
              {account.display_name}
            </p>
            {mock ? (
              <span className="rounded-[6px] border border-signal px-1.5 py-0.5 yord-micro text-signal">
                Mock bridge
              </span>
            ) : null}
          </div>
          <p className="yord-micro">
            {accountSecondaryLabel(account)}
            {account.remote_account_id ? "" : " · local label"}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <StatusChip status={account.status} />
            {busy ? (
              <span className="yord-micro" aria-live="polite">
                {restarts ? "Reconnecting…" : "Starting…"}
              </span>
            ) : null}
          </div>
          {account.last_error ? (
            <p className="yord-notice yord-notice-danger mt-2 max-w-prose">
              {account.last_error}
            </p>
          ) : null}
          {mock ? (
            <p className="mt-2 yord-micro">
              Simulated bridge. Messages stay local and do not reach the network.
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 pl-0 sm:pl-12">
        <Button variant="secondary" size="sm" onClick={onStart} disabled={busy}>
          {busy
            ? restarts
              ? "Reconnecting…"
              : "Starting…"
            : restarts
              ? "Reconnect"
              : "Start"}
        </Button>
        {account.status === "connected" ||
        account.status === "connecting" ||
        account.status === "reconnecting" ? (
          <Button variant="quiet" size="sm" onClick={onStop} disabled={busy}>
            Stop
          </Button>
        ) : null}
        <Button variant="quiet" size="sm" onClick={onRename} disabled={busy}>
          Rename
        </Button>
        <Button variant="quiet" size="sm" onClick={onLogout} disabled={busy}>
          Log out
        </Button>
        <Button variant="danger" size="sm" onClick={onDelete} disabled={busy}>
          Remove
        </Button>
      </div>

      <div className="sm:pl-12">
        <CapabilityList account={account} />
      </div>
    </li>
  );
}

function CapabilityList({ account }: { account: BridgeAccount }) {
  const { capabilitiesFor } = useConnections();
  const capabilities: Capabilities = capabilitiesFor(account.source, account.id);
  const available = CAPABILITY_KEYS.filter((key) => capabilities[key]);
  const missing = capabilityLimitations(capabilities);

  return (
    <details className="mt-1">
      <summary
        className={`inline-flex min-h-11 cursor-pointer items-center gap-1 yord-meta hover:text-ink ${FOCUS_RING}`}
      >
        Capabilities and limits
      </summary>
      <div className="mt-0.5 space-y-1 pb-1 yord-micro">
        <p>
          <span className="font-medium text-ink">Available: </span>
          {available.map((key) => CAPABILITY_LABELS[key]).join(", ") || "None advertised"}
        </p>
        {missing.length > 0 ? (
          <p>
            <span className="font-medium text-ink">Unavailable: </span>
            {missing.join(", ")}
          </p>
        ) : null}
      </div>
    </details>
  );
}

const SIGN_IN_MODES: readonly SignInMode[] = ["bot", "user"];

function ConnectDialog({
  source,
  onClose,
  onCreated,
  onPending,
  onLoginComplete,
  onLoginAbandoned,
}: {
  source: SourceDefinition | null;
  onClose: () => void;
  onCreated: (account: BridgeAccount) => void;
  onPending: (account: BridgeAccount) => void;
  onLoginComplete: () => void;
  onLoginAbandoned: () => void;
}) {
  const { t } = useI18n();
  const [displayName, setDisplayName] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<SignInMode>("bot");
  const [riskAccepted, setRiskAccepted] = useState(false);
  const [errors, setErrors] = useState<AccountFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [pendingAccount, setPendingAccount] = useState<BridgeAccount | null>(null);
  const [login, setLogin] = useState<AccountLoginFlow>(EMPTY_LOGIN_FLOW);
  const [loginCode, setLoginCode] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginCookies, setLoginCookies] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginPhone, setLoginPhone] = useState("");
  const [qrAccount, setQrAccount] = useState<BridgeAccount | null>(null);
  const [qrFlow, setQrFlow] = useState<AccountQrFlow>(EMPTY_QR_FLOW);
  const [qrBusy, setQrBusy] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrNow, setQrNow] = useState(() => Date.now());
  const qrCompleted = useRef(false);

  useEffect(() => {
    if (!source) return;
    setDisplayName(source.label);
    setValues(initialCredentialValues(source));
    setMode(defaultSignInMode(source));
    setRiskAccepted(false);
    setErrors({});
    setFormError(null);
    setPending(false);
    setPendingAccount(null);
    setLogin(EMPTY_LOGIN_FLOW);
    setLoginCode("");
    setLoginPassword("");
    setLoginCookies("");
    setLoginBusy(false);
    setLoginError(null);
    setLoginPhone("");
    setQrAccount(null);
    setQrFlow(EMPTY_QR_FLOW);
    setQrBusy(false);
    setQrError(null);
    qrCompleted.current = false;
  }, [source]);

  const qrAccountId = qrAccount?.id ?? null;
  const qrPhase = qrFlow.phase;

  // Poll the ticket every couple of seconds; the server owns the session.
  useEffect(() => {
    if (!qrAccountId || !qrKeepsPolling(qrFlow)) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const status = await api.accountLoginQr(qrAccountId);
        if (cancelled) return;
        setQrFlow((flow) => applyQrStatus(flow, status));
      } catch (cause) {
        if (cancelled) return;
        setQrFlow((flow) => ({
          ...flow,
          phase: "error",
          error: errorMessage(cause),
        }));
      }
    };
    const timer = window.setInterval(() => void tick(), 2500);
    void tick();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [qrAccountId, qrPhase]);

  // The ticket stops being useful when the countdown runs out; keep the clock
  // honest without waiting for the next poll.
  useEffect(() => {
    if (qrPhase !== "pending" || qrFlow.expiresAt === null) return;
    setQrNow(Date.now());
    const timer = window.setInterval(() => setQrNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [qrPhase, qrFlow.expiresAt]);

  useEffect(() => {
    if (qrPhase !== "connected" || qrCompleted.current) return;
    qrCompleted.current = true;
    onLoginComplete();
  }, [qrPhase, onLoginComplete]);

  if (!source) return null;

  const canUseOwnAccount = supportsUserMode(source);
  const modeSelector = showsModeSelector(source);
  const visibleFields = fieldsForMode(source, mode);
  const needsRiskAcknowledgement = requiresRiskAcknowledgement(source, mode);
  const loginBlocked = needsRiskAcknowledgement && !riskAccepted;
  const canUseQr = supportsQrLogin(source.id);
  const showQr = qrAccount !== null;

  function reset() {
    setValues({});
    setFormError(null);
    setErrors({});
    setRiskAccepted(false);
    setPendingAccount(null);
    setLogin(EMPTY_LOGIN_FLOW);
    setLoginCode("");
    setLoginPassword("");
    setLoginCookies("");
    setLoginBusy(false);
    setLoginError(null);
    setLoginPhone("");
    setQrAccount(null);
    setQrFlow(EMPTY_QR_FLOW);
    setQrBusy(false);
    setQrError(null);
    qrCompleted.current = false;
  }

  function close() {
    reset();
    onClose();
  }

  function abandon() {
    reset();
    onLoginAbandoned();
  }

  async function startQrLogin() {
    if (qrBusy || pending) return;
    const { name, error } = validateAccountDisplayName(source!, displayName);
    if (error) {
      setErrors({ display_name: error });
      return;
    }
    setQrBusy(true);
    setQrError(null);
    setErrors({});
    setFormError(null);
    try {
      const account = await api.createAccount({
        source: source!.id,
        display_name: name,
        credentials: qrLoginCredentials(),
      });
      qrCompleted.current = false;
      setQrAccount(account);
      onPending(account);
      const start = await api.startAccountLoginQr(account.id);
      setQrFlow(applyQrStart(start));
    } catch (cause) {
      setQrError(errorMessage(cause));
    } finally {
      setQrBusy(false);
    }
  }

  async function requestNewQr() {
    if (!qrAccount || qrBusy) return;
    setQrBusy(true);
    setQrError(null);
    try {
      qrCompleted.current = false;
      setQrFlow(applyQrStart(await api.startAccountLoginQr(qrAccount.id)));
    } catch (cause) {
      setQrError(errorMessage(cause));
    } finally {
      setQrBusy(false);
    }
  }

  function chooseMode(next: SignInMode) {
    if (next === "user" && !canUseOwnAccount) return;
    setMode(next);
    setRiskAccepted(false);
    setErrors({});
    setFormError(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (loginBlocked) {
      setFormError(t("connections.acknowledgeRequired"));
      return;
    }
    const current = source!;
    const browserLogin = supportsBrowserLogin(current.id);
    let result;
    if (browserLogin) {
      const { name, error } = validateAccountDisplayName(current, displayName);
      if (error) {
        setErrors({ display_name: error });
        return;
      }
      result = {
        ok: true,
        displayName: name,
        credentials: {} as Record<string, string>,
        errors: {} as AccountFormErrors,
      };
    } else {
      result = validateAccountForm(current, displayName, values, mode);
      if (!result.ok) {
        setErrors(result.errors);
        return;
      }
    }

    setPending(true);
    setErrors({});
    setFormError(null);
    try {
      const account = await api.createAccount({
        source: current.id,
        display_name: result.displayName,
        credentials: result.credentials,
      });
      // Do not keep credentials in memory after the server accepted them.
      setValues(initialCredentialValues(current));
      if (
        supportsInteractiveLogin(current.id) &&
        (mode === "user" || browserLogin) &&
        (account.status === "connecting" || browserLogin)
      ) {
        setPendingAccount(account);
        setLogin(EMPTY_LOGIN_FLOW);
        setLoginCookies("");
        setLoginPhone(values.phone?.trim() ?? "");
        onPending(account);
        return;
      }
      let finalAccount = account;
      if (accountNeedsStart(account)) {
        try {
          const started = await api.startAccount(account.id);
          if (started) finalAccount = started;
        } catch {
          // The account exists; its row will show the bridge error.
        }
      }
      onCreated(finalAccount);
    } catch (cause) {
      setFormError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  async function startLogin() {
    if (!pendingAccount || loginBusy) return;
    setLoginBusy(true);
    setLoginError(null);
    try {
      const result = await api.startAccountLogin(pendingAccount.id);
      const next = applyLoginResult(login, result);
      setLogin(next);
      setLoginPassword("");
      if (next.phase === "browser") {
        setLoginCookies("");
      }
      if (next.phase === "connected") {
        onLoginComplete();
        return;
      }
      if (next.phase === "error") {
        setLoginError(result.detail ?? t("connections.login.failed"));
      }
    } catch (cause) {
      setLoginError(errorMessage(cause));
    } finally {
      setLoginBusy(false);
    }
  }

  async function verifyLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pendingAccount || loginBusy) return;
    let body = loginRequestFor(login, loginCode, loginPassword);
    if (login.phase === "browser") {
      const parsed = snapchatVerifyRequest(loginCookies);
      if (!parsed.ok || !parsed.request) {
        setLoginError(parsed.error ?? "Paste the Snapchat cookies first.");
        return;
      }
      body = {
        ...parsed.request,
        ...(login.browser?.userAgent
          ? { user_agent: login.browser.userAgent }
          : {}),
      };
    }
    if (!body) {
      setLoginError(
        login.phase === "password"
          ? t("connections.login.password")
          : t("connections.login.code"),
      );
      return;
    }
    setLoginBusy(true);
    setLoginError(null);
    try {
      const result = await api.verifyAccountLogin(pendingAccount.id, body);
      const next = applyLoginResult(login, result);
      setLogin(next);
      if (next.phase === "connected") {
        setLoginCookies("");
        onLoginComplete();
        return;
      }
      if (result.state === "browser_required") {
        return;
      }
      if (result.state === "code_invalid") {
        setLoginError(result.detail ?? t("connections.login.codeInvalid"));
        setLoginCode("");
      } else if (next.phase === "error") {
        setLoginError(result.detail ?? t("connections.login.failed"));
      } else if (next.phase === "password") {
        setLoginCode("");
        setLoginPassword("");
        setLoginCookies("");
      }
    } catch (cause) {
      setLoginError(errorMessage(cause));
    } finally {
      setLoginBusy(false);
    }
  }

  const loginMessage = loginError ?? login.error;
  const showLogin = pendingAccount !== null;
  const qrLeft = qrSecondsLeft(qrFlow.expiresAt, qrNow);

  return (
    <Modal
      open={Boolean(source)}
      onClose={
        showQr
          ? qrBusy
            ? () => undefined
            : abandon
          : showLogin
            ? loginBusy
              ? () => undefined
              : abandon
            : pending
              ? () => undefined
              : close
      }
      title={`Connect ${source.label}`}
      description={source.description}
      width="md"
      footer={
        showQr ? (
          <>
            <Button variant="quiet" onClick={abandon} disabled={qrBusy}>
              Cancel
            </Button>
          </>
        ) : showLogin ? (
          <>
            <Button variant="quiet" onClick={abandon} disabled={loginBusy}>
              {t("connections.login.cancel")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="quiet" onClick={close} disabled={pending}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form={`connect-${source.id}-form`}
              disabled={pending || loginBlocked}
            >
              {pending ? "Connecting…" : "Connect and start"}
            </Button>
          </>
        )
      }
    >
      {showQr ? (
        <div className="space-y-4">
          <div className="yord-notice yord-notice-signal space-y-1">
            <StatusChip status="pairing" />
            <p className="yord-body font-medium text-ink">
              Scan this code with the {source.label} app
            </p>
            <p className="yord-meta">
              Open Discord on your phone, tap your avatar, then Scan QR code. No
              password or token is typed here.
            </p>
          </div>

          {qrFlow.phase === "pending" && qrFlow.qr && qrLeft > 0 ? (
            <div className="space-y-3">
              <div className="flex justify-center">
                <div className="qr-frame mx-auto w-full max-w-[17rem] p-4">
                  <QRCode
                    value={qrFlow.qr}
                    size={256}
                    bgColor="var(--color-ink)"
                    fgColor="var(--color-paper)"
                    style={{ width: "100%", height: "auto" }}
                    aria-label="Discord sign-in QR code"
                  />
                </div>
              </div>
              <p className="text-center yord-meta">
                Code expires in{" "}
                <span className="tabular-nums text-ink">{qrCountdown(qrLeft)}</span>.
              </p>
              <p className="text-center yord-micro">
                This code is a credential. Do not share a screenshot.
              </p>
            </div>
          ) : null}

          {qrFlow.phase === "expired" ||
          (qrFlow.phase === "pending" && qrLeft === 0) ? (
            <div className="yord-panel px-4 py-4 text-center">
              <p className="yord-body font-medium text-ink">The code expired</p>
              <p className="mt-1 yord-meta">
                Sign-in codes are short-lived. Get a fresh one to continue.
              </p>
              <Button
                variant="primary"
                size="sm"
                className="mt-3"
                onClick={() => void requestNewQr()}
                disabled={qrBusy}
              >
                {qrBusy ? "Requesting…" : "Get a new code"}
              </Button>
            </div>
          ) : null}

          {qrFlow.phase === "error" ? (
            <div className="space-y-3">
              <p role="alert" className="yord-notice yord-notice-danger yord-body">
                {qrFlow.error ?? "The QR sign-in failed."}
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void requestNewQr()}
                disabled={qrBusy}
              >
                {qrBusy ? "Requesting…" : "Try again"}
              </Button>
            </div>
          ) : null}

          {qrError ? (
            <p role="alert" className="yord-notice yord-notice-danger yord-body">
              {qrError}
            </p>
          ) : null}

          <p className="border-t border-rule pt-4 yord-micro">
            The code links this server to your account the same way the phone app
            links a device. Cancelling leaves the saved account disconnected.
          </p>
        </div>
      ) : showLogin ? (
        login.phase === "browser" ? (
          <div className="space-y-4">
            <div className="yord-notice yord-notice-signal space-y-1">
              <p className="yord-body font-medium text-ink">
                Sign in to {source.label} in your browser
              </p>
              <p className="yord-meta">
                {pendingAccount.last_error ?? t("connections.login.pending")}
              </p>
            </div>

            {login.detail ? (
              <p className="yord-meta text-ink" aria-live="polite">
                {login.detail}
              </p>
            ) : null}
            {loginMessage ? (
              <p role="alert" className="yord-meta text-danger">
                {loginMessage}
              </p>
            ) : null}

            <div className="space-y-2 border-y border-rule py-3">
              {login.browser?.loginUrl ? (
                <a
                  href={login.browser.loginUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-ink bg-ink px-3.5 text-ui font-medium text-paper transition-opacity hover:opacity-90 ${FOCUS_RING}`}
                >
                  Open Snapchat sign-in
                  <ExternalIcon className="h-3.5 w-3.5" />
                </a>
              ) : null}
              <p className="yord-meta">
                Sign in with your Snapchat account in that browser window, then
                return here and paste the cookies from that signed-in session
                {login.browser?.cookieDomains.length
                  ? ` (${login.browser.cookieDomains.join(", ")})`
                  : ""}
                .
              </p>
            </div>

            <form onSubmit={verifyLogin} className="space-y-3" autoComplete="off">
              <Field
                label="Snapchat cookies"
                htmlFor={`login-cookies-${source.id}`}
                hint="Paste the Cookie header (name=value; …) or export the cookies / storage state as JSON from your browser's developer tools."
              >
                <textarea
                  id={`login-cookies-${source.id}`}
                  value={loginCookies}
                  onChange={(event) => setLoginCookies(event.target.value)}
                  className={`${inputClass} min-h-28 font-mono text-xs`}
                  placeholder="name=value; name2=value2"
                  spellCheck={false}
                  autoComplete="off"
                  autoFocus
                />
              </Field>
              <Button variant="primary" type="submit" disabled={loginBusy}>
                {loginBusy
                  ? t("connections.login.verifying")
                  : "Verify cookies"}
              </Button>
            </form>

            <p className="border-t border-rule pt-4 yord-micro">
              The cookies are sent once over the connection to your server and
              stored encrypted. They are never shown again.
            </p>
          </div>
        ) : (
        <div className="space-y-4">
          <div className="yord-notice yord-notice-signal space-y-1">
            <p className="yord-body font-medium text-ink">
              {t("connections.login.title")}
            </p>
            <p className="yord-meta">
              {pendingAccount.last_error ?? t("connections.login.pending")}
            </p>
          </div>

          {login.detail ? (
            <p className="yord-meta text-ink" aria-live="polite">
              {login.detail}
            </p>
          ) : null}
          {loginMessage ? (
            <p role="alert" className="yord-meta text-danger">
              {loginMessage}
            </p>
          ) : null}

          {login.phase === "start" || login.phase === "error" ? (
            <Button variant="primary" onClick={() => void startLogin()} disabled={loginBusy}>
              {loginBusy
                ? t("auth.signingIn")
                : login.phase === "error"
                  ? t("connections.login.retry")
                  : source.id === "telegram"
                    ? t("connections.login.sendCode")
                    : t("auth.signIn")}
            </Button>
          ) : null}

          {loginAcceptsInput(login) ? (
            <form onSubmit={verifyLogin} className="space-y-3" autoComplete="off">
              {login.phase === "code" ? (
                <Field
                  label={t("connections.login.code")}
                  htmlFor={`login-code-${source.id}`}
                  {...(source.id === "telegram"
                    ? {
                        hint: t("connections.login.codeHint", {
                          phone: loginPhone || "…",
                        }),
                      }
                    : {})}
                >
                  <input
                    id={`login-code-${source.id}`}
                    value={loginCode}
                    onChange={(event) => setLoginCode(event.target.value)}
                    className={inputClass}
                    autoComplete="one-time-code"
                    inputMode={source.id === "telegram" ? "numeric" : "text"}
                    spellCheck={false}
                    autoFocus
                  />
                </Field>
              ) : (
                <Field
                  label={t("connections.login.password")}
                  htmlFor={`login-password-${source.id}`}
                  hint={t("connections.login.passwordHint")}
                >
                  <input
                    id={`login-password-${source.id}`}
                    type="password"
                    value={loginPassword}
                    onChange={(event) => setLoginPassword(event.target.value)}
                    className={inputClass}
                    autoComplete="current-password"
                    autoFocus
                  />
                </Field>
              )}
              <Button variant="primary" type="submit" disabled={loginBusy}>
                {loginBusy
                  ? t("connections.login.verifying")
                  : t("connections.login.verify")}
              </Button>
            </form>
          ) : null}

          {login.phase === "connected" ? (
            <p className="yord-notice yord-notice-signal yord-meta text-ink">
              {t("connections.login.connected")}
            </p>
          ) : null}
        </div>
        )
      ) : (
        <form
          id={`connect-${source.id}-form`}
          onSubmit={submit}
          className="space-y-4"
          autoComplete="off"
        >
          {modeSelector ? (
            <fieldset>
              <legend className="yord-label">
                {t("connections.mode")}
              </legend>
              <div
                className="mt-1.5 grid gap-2 sm:grid-cols-2"
                role="radiogroup"
                aria-label={t("connections.mode")}
              >
                {SIGN_IN_MODES.map((option) => {
                  const active = mode === option;
                  const disabled = option === "user" && !canUseOwnAccount;
                  return (
                    <button
                      key={option}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={disabled || pending}
                      onClick={() => chooseMode(option)}
                      className={[
                        "min-h-11 rounded-xl border px-3.5 py-2.5 text-left transition-colors",
                        active
                          ? "border-ink bg-ink text-paper"
                          : "border-edge text-ink hover:border-signal",
                        disabled ? "cursor-not-allowed opacity-45" : "",
                        FOCUS_RING,
                      ].join(" ")}
                    >
                      <span className="block text-ui font-medium">
                        {option === "bot"
                          ? t("connections.modeBot")
                          : t("connections.modeUser")}
                      </span>
                      <span
                        className={`mt-0.5 block yord-micro ${
                          active ? "text-paper/75" : ""
                        }`}
                      >
                        {option === "bot"
                          ? t("connections.modeBotHint")
                          : t("connections.modeUserHint")}
                      </span>
                    </button>
                  );
                })}
              </div>
              {!canUseOwnAccount ? (
                <p className="mt-1.5 yord-meta">
                  {t("connections.modeUnavailable")}
                </p>
              ) : null}
            </fieldset>
          ) : null}

          <Field
            label="Account name"
            htmlFor={`account-name-${source.id}`}
            hint="A local label. It is never sent to the network."
            error={errors.display_name}
          >
            <input
              id={`account-name-${source.id}`}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              className={inputClass}
              maxLength={80}
            />
          </Field>

          {canUseQr && mode === "user" ? (
            <div className="space-y-2 border-y border-rule py-3">
              <Button
                variant="secondary"
                type="button"
                onClick={() => void startQrLogin()}
                disabled={pending || qrBusy}
                className="w-full sm:w-auto"
              >
                {qrBusy ? "Starting the QR sign-in…" : "Connect with a QR code"}
              </Button>
              <p className="yord-micro">
                Scan it with the {source.label} app on your phone. Nothing is
                typed here. Otherwise sign in with the details below.
              </p>
            </div>
          ) : null}

          {supportsBrowserLogin(source.id) ? (
            <div className="space-y-1 border-y border-rule py-3">
              <p className="yord-meta text-ink">
                {source.label} signs in through its website.
              </p>
              <p className="yord-micro">
                Click Connect and start, then sign in on {source.label}&apos;s
                page and paste the cookies from that browser session to finish.
              </p>
            </div>
          ) : (
          visibleFields.map((field) => {
            const id = credentialFieldId(source.id, field.name);
            const error = errors[field.name];
            return (
              <Field
                key={field.name}
                label={field.label}
                htmlFor={id}
                optional={!field.required}
                hint={field.help}
                error={error}
              >
                {field.type === "textarea" ? (
                  <textarea
                    id={id}
                    value={values[field.name] ?? ""}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        [field.name]: event.target.value,
                      }))
                    }
                    placeholder={field.placeholder}
                    className={`${inputClass} min-h-24`}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={Boolean(error)}
                  />
                ) : field.type === "select" ? (
                  <select
                    id={id}
                    value={values[field.name] ?? ""}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        [field.name]: event.target.value,
                      }))
                    }
                    className={inputClass}
                    aria-invalid={Boolean(error)}
                  >
                    <option value="">Choose…</option>
                    {(field.options ?? []).map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={id}
                    type={
                      field.type === "password"
                        ? "password"
                        : field.type === "number"
                          ? "number"
                          : "text"
                    }
                    value={values[field.name] ?? ""}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        [field.name]: event.target.value,
                      }))
                    }
                    placeholder={field.placeholder}
                    className={inputClass}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={Boolean(error)}
                  />
                )}
              </Field>
            );
          })
          )}

          {needsRiskAcknowledgement ? (
            <div className="yord-notice yord-notice-signal space-y-2">
              <p className="yord-meta text-ink">
                {t("connections.unofficialWarning")}
              </p>
              <label className="flex min-h-11 cursor-pointer items-start gap-2.5 py-1 yord-body">
                <input
                  type="checkbox"
                  checked={riskAccepted}
                  onChange={(event) => {
                    setRiskAccepted(event.target.checked);
                    setFormError(null);
                  }}
                  className="mt-1 h-5 w-5 shrink-0 accent-signal"
                />
                <span>{t("connections.unofficialAcknowledge")}</span>
              </label>
              {!riskAccepted ? (
                <p className="yord-micro">
                  {t("connections.acknowledgeRequired")}
                </p>
              ) : null}
            </div>
          ) : null}

          <p className="yord-notice yord-notice-plain yord-micro">
            Credentials are sent once over the connection to your server and stored
            encrypted. They are never shown again, and the public API never returns
            them. A bridge can receive them only while it starts.
          </p>

          {formError ? (
            <p role="alert" className="yord-meta text-danger">
              {formError}
            </p>
          ) : null}
        </form>
      )}
    </Modal>
  );
}

function RenameDialog({
  account,
  onClose,
  onRenamed,
}: {
  account: BridgeAccount | null;
  onClose: () => void;
  onRenamed: (account: BridgeAccount) => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!account) return;
    setName(account.display_name);
    setError(null);
    setPending(false);
  }, [account]);

  if (!account) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const value = name.trim();
    if (!value) {
      setError("Give the account a name.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const updated = await api.updateAccount(account!.id, { display_name: value });
      onRenamed(updated);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open={Boolean(account)}
      onClose={pending ? () => undefined : onClose}
      title="Rename account"
      description="The display name is a local label. It does not change anything on the network."
      footer={
        <>
          <Button variant="quiet" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="rename-account-form"
            disabled={pending}
          >
            {pending ? "Saving…" : "Save name"}
          </Button>
        </>
      }
    >
      <form id="rename-account-form" onSubmit={submit} className="space-y-3">
        <Field label="Account name" htmlFor="rename-account-name" error={error}>
          <input
            id="rename-account-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={inputClass}
            maxLength={80}
          />
        </Field>
      </form>
    </Modal>
  );
}

/** A short truthful status for the sources page heading. */
export function connectionsSummary(accounts: BridgeAccount[]): string {
  if (accounts.length === 0) return "No accounts connected";
  const connected = accounts.filter((account) => account.status === "connected").length;
  const connecting = accounts.filter(
    (account) =>
      account.status === "connecting" || account.status === "reconnecting",
  ).length;
  const errors = accounts.filter((account) => account.status === "error").length;
  const mock = accounts.filter(isMockAccount).length;
  const parts = [`${connected} of ${accounts.length} connected`];
  if (connecting > 0) parts.push(`${connecting} connecting`);
  if (errors > 0) parts.push(`${errors} ${errors === 1 ? "error" : "errors"}`);
  if (mock > 0) parts.push(`${mock} mock`);
  return parts.join(" · ");
}
