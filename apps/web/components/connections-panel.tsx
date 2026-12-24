"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import QRCode from "react-qr-code";

import { ConnectionState } from "@/components/connection-state";
import { SourceBadge } from "@/components/source-badge";
import { useConnections } from "@/components/connections-provider";
import { useControlRoom } from "@/components/control-room";
import { useM3Theme } from "@/components/m3-theme-provider";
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
import { M3_COLORS } from "@/lib/m3";
import {
  accountNeedsStart,
  accountSecondaryLabel,
  credentialFieldId,
  defaultSignInMode,
  fieldsForMode,
  initialCredentialValues,
  qrLoginCredentials,
  requiresRiskAcknowledgement,
  showsModeSelector,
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
  type AccountLoginFlow,
} from "@/lib/account-login";
import type {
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

function errorMessage(error: unknown): string {
  if (isApiError(error)) return error.displayMessage;
  if (error instanceof Error) return error.message;
  return "That action did not complete.";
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

  return (
    <div className={compact ? "py-2" : "py-2"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-body-medium text-on-surface-variant">
            Each source has its own bridge and its own limits. ppipac only shows
            actions the bridge advertises.
          </p>
          {!accountsAvailable && !loading ? (
            <p className="mt-2 rounded-md bg-tertiary-container px-4 py-3 text-body-small text-on-tertiary-container">
              {sourcesAvailable
                ? "This server lists sources but does not expose account management yet. WhatsApp pairing still works."
                : "This server does not expose the multi-source account API yet. WhatsApp pairing still works."}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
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
          >
            <RetryIcon className="h-3.5 w-3.5" />
            {loading ? "Reading…" : "Refresh"}
          </Button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-3 rounded-md bg-error-container px-4 py-3 text-body-small text-on-error-container">
          {error}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="mt-3 rounded-md bg-error-container px-4 py-3 text-body-small text-on-error-container">
          {actionError}
        </p>
      ) : null}

      {loading && sources.length === 0 ? (
        <p className="mt-4 text-body-medium text-on-surface-variant" aria-live="polite">
          Reading sources…
        </p>
      ) : null}

      <div className="mt-2 divide-y divide-outline-variant">
        {sources.map((source) => {
          const sourceAccounts = accountsForSource(source.id);
          return (
            <section key={source.id} className="py-5" aria-labelledby={`source-${source.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3
                    id={`source-${source.id}`}
                    className="flex flex-wrap items-center gap-2 text-title-medium text-on-surface"
                  >
                    {source.label}
                    <SourceBadge source={source.id} />
                  </h3>
                  <p className="mt-1 max-w-prose text-body-small text-on-surface-variant">
                    {source.description}
                  </p>
                  {source.docs_url ? (
                    <a
                      href={source.docs_url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="m3-state mt-1 inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-label-large text-primary underline underline-offset-4"
                    >
                      Setup documentation
                      <ExternalIcon className="h-3 w-3" />
                    </a>
                  ) : null}
                </div>

                {source.id === "sms" ? (
                  <span className="text-label-small text-on-surface-variant">Managed on your phone</span>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!canConnect && source.id !== "whatsapp"}
                    title={
                      canConnect || source.id === "whatsapp"
                        ? undefined
                        : "This server does not expose account management yet."
                    }
                    onClick={() => {
                      if (source.id === "whatsapp") openWhatsApp();
                      else setConnectSource(source);
                    }}
                  >
                    {source.id === "whatsapp"
                      ? sourceAccounts.length > 0
                        ? "Pair another device"
                        : "Pair WhatsApp"
                      : sourceAccounts.length > 0
                        ? `Add ${source.label} account`
                        : `Connect ${source.label}`}
                  </Button>
                )}
              </div>

              <div className="mt-3">
                {sourceAccounts.length === 0 ? (
                  <p className="text-body-small text-on-surface-variant">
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
                  <ul className="divide-y divide-outline-variant border-t border-outline-variant">
                    {sourceAccounts.map((account) => (
                      <AccountRow
                        key={account.id}
                        account={account}
                        busy={busyId === account.id}
                        onStart={() => void runAccountAction(account, "start")}
                        onStop={() => void runAccountAction(account, "stop")}
                        onLogout={() => setConfirm({ kind: "logout", account })}
                        onRename={() => setRenameAccount(account)}
                        onDelete={() => setConfirm({ kind: "delete", account })}
                      />
                    ))}
                  </ul>
                )}
              </div>
            </section>
          );
        })}
      </div>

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
        <p className="text-body-medium text-on-surface-variant">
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
        <p className="text-body-medium text-on-surface-variant">
          Removing {confirm?.account.display_name} cannot be undone from the web
          client. The network may still hold data according to its own retention
          rules.
        </p>
      </ConfirmDialog>

      <p className="mt-4 border-t border-outline-variant pt-4 text-label-small text-on-surface-variant">
        Credentials are sent once to your server, stored encrypted at rest, and
        never returned by the public API. A bridge receives them only while
        starting. Mock accounts are labelled wherever they appear.
        {!sourcesAvailable ? " The source list shown here is the client fallback." : ""}
      </p>
    </div>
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
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-title-small text-on-surface">
            {account.display_name}
            {mock ? (
              <span className="rounded-sm border border-outline-variant px-2 py-0.5 text-label-small text-on-surface-variant">
                Mock bridge
              </span>
            ) : null}
          </p>
          <p className="mt-0.5 text-label-small text-on-surface-variant">
            {accountSecondaryLabel(account)}
            {account.remote_account_id ? "" : " · local label"}
          </p>
          <ConnectionState
            status={account.status}
            mock={mock}
            className="mt-1"
          />
          {account.last_error ? (
            <p className="mt-1 max-w-prose text-label-small text-error">
              {account.last_error}
            </p>
          ) : null}
          {mock ? (
            <p className="mt-1 text-label-small text-on-surface-variant">
              Simulated bridge. Messages stay local and do not reach the network.
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {accountNeedsStart(account) ? (
            <Button variant="secondary" size="sm" onClick={onStart} disabled={busy}>
              {busy ? "Starting…" : "Start"}
            </Button>
          ) : (
            <Button variant="secondary" size="sm" onClick={onStart} disabled={busy}>
              {busy ? "Working…" : "Reconnect"}
            </Button>
          )}
          {account.status === "connected" || account.status === "connecting" ? (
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
      </div>

      <CapabilityList account={account} />
    </li>
  );
}

function CapabilityList({ account }: { account: BridgeAccount }) {
  const { capabilitiesFor } = useConnections();
  const capabilities: Capabilities = capabilitiesFor(account.source, account.id);
  const available = CAPABILITY_KEYS.filter((key) => capabilities[key]);
  const missing = capabilityLimitations(capabilities);

  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-label-small text-on-surface-variant hover:text-on-surface">
        Capabilities and limits
      </summary>
      <div className="mt-1.5 space-y-1 text-label-small text-on-surface-variant">
        <p>
          <span className="font-medium text-on-surface">Available: </span>
          {available.map((key) => CAPABILITY_LABELS[key]).join(", ") || "None advertised"}
        </p>
        {missing.length > 0 ? (
          <p>
            <span className="font-medium text-on-surface">Unavailable: </span>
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
  const { resolvedScheme } = useM3Theme();
  const qrColors = M3_COLORS[resolvedScheme];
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
    const result = validateAccountForm(current, displayName, values, mode);
    if (!result.ok) {
      setErrors(result.errors);
      return;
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
        mode === "user" &&
        account.status === "connecting"
      ) {
        setPendingAccount(account);
        setLogin(EMPTY_LOGIN_FLOW);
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
    const body = loginRequestFor(login, loginCode, loginPassword);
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
        onLoginComplete();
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
          <div className="space-y-1 rounded-md border-l-2 border-primary bg-surface-container-low px-4 py-3">
            <p className="text-title-small text-on-surface">
              Scan this code with the {source.label} app
            </p>
            <p className="text-body-small text-on-surface-variant">
              Open Discord on your phone, tap your avatar, then Scan QR code. No
              password or token is typed here.
            </p>
          </div>

          {qrFlow.phase === "pending" && qrFlow.qr && qrLeft > 0 ? (
            <div className="space-y-3">
              <div className="flex justify-center">
                <div className="qr-frame w-full max-w-[17rem]">
                  <QRCode
                    value={qrFlow.qr}
                    size={256}
                    bgColor={qrColors.surfaceContainerLowest}
                    fgColor={qrColors.onSurface}
                    style={{ width: "100%", height: "auto" }}
                    aria-label="Discord sign-in QR code"
                  />
                </div>
              </div>
              <p className="text-center text-body-medium text-on-surface-variant" aria-live="polite">
                Code expires in{" "}
                <span className="tabular-nums text-on-surface">{qrCountdown(qrLeft)}</span>.
              </p>
              <p className="text-center text-label-small text-on-surface-variant">
                This code is a credential. Do not share a screenshot.
              </p>
            </div>
          ) : null}

          {qrFlow.phase === "expired" ||
          (qrFlow.phase === "pending" && qrLeft === 0) ? (
            <div className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-4 text-center">
              <p className="text-title-small text-on-surface">The code expired</p>
              <p className="mt-1 text-body-small text-on-surface-variant">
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
              <p role="alert" className="rounded-md bg-error-container px-4 py-3 text-body-medium text-on-error-container">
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
            <p role="alert" className="rounded-md bg-error-container px-4 py-3 text-body-medium text-on-error-container">
              {qrError}
            </p>
          ) : null}

          <p className="border-t border-outline-variant pt-4 text-label-small text-on-surface-variant">
            The code links this server to your account the same way the phone app
            links a device. Cancelling leaves the saved account disconnected.
          </p>
        </div>
      ) : showLogin ? (
        <div className="space-y-4">
          <div className="space-y-1 border-l-2 border-primary pl-3">
            <p className="text-title-small text-on-surface">
              {t("connections.login.title")}
            </p>
            <p className="text-body-small text-on-surface-variant">
              {pendingAccount.last_error ?? t("connections.login.pending")}
            </p>
          </div>

          {login.detail ? (
            <p className="text-body-small text-on-surface" aria-live="polite">
              {login.detail}
            </p>
          ) : null}
          {loginMessage ? (
            <p role="alert" className="text-body-small text-error">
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
            <p className="rounded-md bg-tertiary-container px-4 py-3 text-body-small text-on-tertiary-container">
              {t("connections.login.connected")}
            </p>
          ) : null}
        </div>
      ) : (
        <form
          id={`connect-${source.id}-form`}
          onSubmit={submit}
          className="space-y-4"
          autoComplete="off"
        >
          {modeSelector ? (
            <fieldset>
              <legend className="text-title-small text-primary">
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
                        "m3-state rounded-md border px-4 py-3 text-left transition-colors",
                        active
                          ? "border-transparent bg-secondary-container text-on-secondary-container"
                          : "border-outline-variant bg-surface text-on-surface",
                        disabled ? "cursor-not-allowed opacity-38" : "",
                      ].join(" ")}
                    >
                      <span className="block text-title-small">
                        {option === "bot"
                          ? t("connections.modeBot")
                          : t("connections.modeUser")}
                      </span>
                      <span
                        className={`mt-0.5 block text-body-small ${
                          active ? "text-on-secondary-container" : "text-on-surface-variant"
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
                <p className="mt-1.5 text-body-small text-on-surface-variant">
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
            <div className="space-y-2 border-y border-outline-variant py-3">
              <Button
                variant="secondary"
                type="button"
                onClick={() => void startQrLogin()}
                disabled={pending || qrBusy}
                className="w-full sm:w-auto"
              >
                {qrBusy ? "Starting the QR sign-in…" : "Connect with a QR code"}
              </Button>
              <p className="text-label-small text-on-surface-variant">
                Scan it with the {source.label} app on your phone. Nothing is
                typed here. Otherwise sign in with the details below.
              </p>
            </div>
          ) : null}

          {visibleFields.map((field) => {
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
          })}

          {needsRiskAcknowledgement ? (
            <div className="space-y-2 border-l-2 border-primary pl-3">
              <p className="text-body-small text-on-surface">
                {t("connections.unofficialWarning")}
              </p>
              <label className="flex items-start gap-2 text-body-small text-on-surface">
                <input
                  type="checkbox"
                  checked={riskAccepted}
                  onChange={(event) => {
                    setRiskAccepted(event.target.checked);
                    setFormError(null);
                  }}
                  className="mt-1 h-4 w-4 accent-primary"
                />
                <span>{t("connections.unofficialAcknowledge")}</span>
              </label>
              {!riskAccepted ? (
                <p className="text-label-small text-on-surface-variant">
                  {t("connections.acknowledgeRequired")}
                </p>
              ) : null}
            </div>
          ) : null}

          <p className="border-l-2 border-outline-variant pl-3 text-label-small text-on-surface-variant">
            Credentials are sent once over the connection to your server and stored
            encrypted. They are never shown again, and the public API never returns
            them. A bridge can receive them only while it starts.
          </p>

          {formError ? (
            <p role="alert" className="text-body-small text-error">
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
  const mock = accounts.filter(isMockAccount).length;
  return `${connected} of ${accounts.length} connected${mock > 0 ? ` · ${mock} mock` : ""}`;
}
