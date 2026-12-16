//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";
import {
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";

import { AccountQrSheet } from "@/components/account-qr-sheet";
import { AddAppsWindow } from "@/components/add-apps-window";
import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { PressableScale } from "@/components/ui/pressable-scale";
import { Reveal } from "@/components/ui/reveal";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import {
  ADD_APPS_CLOSED,
  addAppsLauncher,
  addAppsPick,
  fieldDelay,
  otpPasteOffer,
  type AddAppsState,
  type Rect,
} from "@/lib/add-apps";
import { api, describeError } from "@/lib/api";
import {
  accountStatusLabel,
  accountsForSource,
  applyLoginResult,
  buildAccountCredentials,
  credentialFields,
  EMPTY_LOGIN_FLOW,
  firstMissingCredential,
  loginFormFields,
  loginPanelFor,
  loginRequestFor,
  loginStepFor,
  reconnectNeedsLogin,
  signInModeFor,
  sourceFromRouteParam,
  sourceLabel,
  sourceMeta,
  supportsInteractiveLogin,
  supportsQrLogin,
  type AccountLoginFlow,
} from "@/lib/beta";
import { formatPhone } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useRealtime } from "@/lib/realtime";
import { colors, fonts, radius } from "@/lib/theme";
import { useKeyboardInset } from "@/lib/use-keyboard";
import {
  removeAccountCache,
  useAccounts,
  useSources,
  upsertAccountCache,
} from "@/lib/use-beta";
import type { BridgeAccount, CredentialField, Source } from "@/lib/types";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="label">{title}</AppText>
      <View style={styles.sectionBody}>{children}</View>
    </View>
  );
}

function statusTone(status: BridgeAccount["status"]): string {
  if (status === "connected") return colors.signal;
  if (status === "error") return colors.danger;
  if (status === "connecting") return colors.moss;
  return colors.edge;
}

export default function AccountsScreen() {
  const router = useRouter();
  const dialog = useDialog();
  const params = useLocalSearchParams<{ source?: string }>();
  const realtime = useRealtime();
  const { t } = useI18n();
  const {
    accounts,
    supported,
    error: accountsError,
    refetch,
  } = useAccounts();
  const {
    sources,
    supported: sourcesSupported,
    error: sourcesError,
  } = useSources();
  const [selected, setSelected] = useState<Source | null>(null);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loginAccount, setLoginAccount] = useState<BridgeAccount | null>(null);
  const [login, setLogin] = useState<AccountLoginFlow>(EMPTY_LOGIN_FLOW);
  const [loginCode, setLoginCode] = useState("");
  /** A code found on the clipboard while the code field is empty. */
  const [otpOffer, setOtpOffer] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginPhone, setLoginPhone] = useState("");
  /** The saved-session import step: a screen of its own, not a form field. */
  const [importing, setImporting] = useState(false);
  /** A QR sign-in needs an account first; it stays here while the sheet polls. */
  const [qrAccount, setQrAccount] = useState<BridgeAccount | null>(null);
  /** Reconnecting an existing account: cancelling keeps it instead of deleting. */
  const [qrReconnect, setQrReconnect] = useState(false);
  /** The full-screen window: closed → launcher → login/manage → back. */
  const [addApps, setAddApps] = useState<AddAppsState>(ADD_APPS_CLOSED);
  const [addAppsAnchor, setAddAppsAnchor] = useState<Rect | null>(null);
  /** A `?source=` deep link fades in; a button press morphs. */
  const [addAppsDirect, setAddAppsDirect] = useState(false);
  const [addAppsNotice, setAddAppsNotice] = useState<string | null>(null);
  const addAppsTrigger = useRef<ComponentRef<typeof View>>(null);
  /** Android edge-to-edge does not resize for the IME; see `useKeyboardInset`. */
  const keyboardInset = useKeyboardInset();

  const selectedInfo = useMemo(
    () => sources.find((source) => source.id === selected) ?? null,
    [selected, sources],
  );

  /** "Add apps" opens this screen with the tapped source in the route. */
  const routeSource = sourceFromRouteParam(
    params.source,
    sources.map((source) => source.id),
  );
  const appliedRouteSource = useRef<Source | null>(null);

  /**
   * The bridge still understands both Instagram modes, but the app only offers
   * the personal path now: Jachym does not want the Graph API pushed.
   */
  const activeMode = selected ? signInModeFor(selected) : "user";

  const fields = selectedInfo
    ? credentialFields(selectedInfo.credential_fields, activeMode)
    : [];
  // The session field has its own import step; the password form never shows
  // it, so it cannot read as an optional extra next to the password.
  const formFields = loginFormFields(fields);
  const requiredFields = formFields.filter((field) => field.required);
  const optionalFields = formFields.filter((field) => !field.required);

  function resetLogin() {
    setLoginAccount(null);
    setLogin(EMPTY_LOGIN_FLOW);
    setLoginCode("");
    setOtpOffer(null);
    setLoginBusy(false);
    setLoginError(null);
    setLoginPhone("");
    setImporting(false);
  }

  function clearForm() {
    setSelected(null);
    setCredentials({});
    setError(null);
    resetLogin();
  }

  /** Set the form up for a source without the old grid's tap-to-toggle. */
  function prepareSource(source: Source) {
    setSelected(source);
    setCredentials(
      Object.fromEntries(
        sourceMeta(source).credential_fields.map((field) => [field.name, ""]),
      ),
    );
    setError(null);
    setNotice(null);
    resetLogin();
  }

  // Selecting the source from the route reuses `prepareSource`, so the form
  // (fields, mode, login state) is set up exactly as a tile tap would.
  useEffect(() => {
    if (!routeSource || appliedRouteSource.current === routeSource) return;
    appliedRouteSource.current = routeSource;
    if (routeSource === "whatsapp") {
      setAddApps(ADD_APPS_CLOSED);
      router.push("/(app)/connect");
      return;
    }
    prepareSource(routeSource);
    setAddAppsAnchor(null);
    setAddAppsDirect(true);
    setAddAppsNotice(null);
    // The inbox sheet and this window share one launcher, so a connected app
    // opens its manage view and the rest open the login form.
    setAddApps(
      addAppsPick(
        routeSource,
        accountsForSource(accounts, routeSource).length > 0,
      ),
    );
  }, [routeSource]);

  function openAddApps() {
    setAddAppsNotice(null);
    // The window grows out of the button, so the button's window rect is the
    // start of the morph. A failed measurement falls back to a plain fade.
    addAppsTrigger.current?.measureInWindow((x, y, width, height) => {
      if (width > 0 && height > 0) {
        setAddAppsAnchor({ x, y, width, height });
        setAddAppsDirect(false);
      } else {
        setAddAppsAnchor(null);
        setAddAppsDirect(true);
      }
      setAddApps(addAppsLauncher());
    });
  }

  function pickSource(source: Source) {
    const available =
      source === "whatsapp" ||
      (supported && sources.some((entry) => entry.id === source));
    if (!available) {
      setAddAppsNotice(`${sourceLabel(source)} is not available on this server.`);
      return;
    }
    setAddAppsNotice(null);
    if (source === "whatsapp") {
      // WhatsApp pairs on its own screen. The tile exists so the inbox sheet
      // and this window offer the same apps.
      closeAddApps();
      router.push("/(app)/connect");
      return;
    }
    prepareSource(source);
    const connected = accountsForSource(accounts, source).length > 0;
    setAddApps(addAppsPick(source, connected));
  }

  function closeAddApps() {
    if (formBusy || loginBusy) return;
    if (qrAccount) cancelQrLogin();
    else if (loginAccount) cancelLogin();
    else clearForm();
    setAddAppsNotice(null);
    setAddApps(ADD_APPS_CLOSED);
  }

  function backAddApps() {
    if (formBusy || loginBusy) return;
    if (addApps.phase === "login") {
      // A half-finished sign-in is dropped on the way out, exactly like the
      // old cancel: the launcher has no place for an account that can never
      // connect.
      if (qrAccount) cancelQrLogin();
      else if (loginAccount) cancelLogin();
      else clearForm();
      setAddAppsNotice(null);
      setAddApps(addAppsLauncher());
      return;
    }
    if (addApps.phase === "manage") {
      setAddApps(addAppsLauncher());
      return;
    }
    closeAddApps();
  }

  function openLoginFromManage(source: Source) {
    prepareSource(source);
    setAddApps({ phase: "login", source });
  }

  async function connect() {
    if (!selected || !selectedInfo) return;
    const missing = firstMissingCredential(fields, credentials);
    if (missing) {
      setError(
        selected === "instagram" && missing.name === "password"
          ? "Enter your password or import a session."
          : `${missing.label} required.`,
      );
      return;
    }
    const phone = (credentials.phone ?? "").trim();
    setFormBusy(true);
    setError(null);
    setNotice(null);
    try {
      const account = await api.createAccount({
        source: selected,
        display_name: selectedInfo.label,
        credentials: buildAccountCredentials(
          selectedInfo.credential_fields,
          credentials,
          activeMode,
        ),
      });
      upsertAccountCache(account);
      const importedSession = (credentials.session ?? "").trim().length > 0;
      // The username stays: the failed panel can move to the import step,
      // which still sends it with the session. The password is dropped once
      // it has been used.
      setCredentials(
        selected === "instagram" ? { username: credentials.username ?? "" } : {},
      );
      if (
        supportsInteractiveLogin(selected) &&
        activeMode === "user" &&
        (account.status === "connecting" || account.status === "error")
      ) {
        // A rejected imported session cannot be repaired by the password
        // login (Instagram's private API is gone), so keep the failed panel
        // and let the person import a fresh one instead.
        if (importedSession) {
          setLoginAccount(account);
          setLogin({ phase: "error", detail: account.last_error, error: account.last_error });
          setLoginError(account.last_error ?? t("connections.login.failed"));
          refetch();
          return;
        }
        // The account exists but still needs a code (Telegram) or the 2FA code
        // Discord/Instagram asks for. An `error` lands here too: the failed
        // start must not hide the step that can still finish the sign-in.
        setLoginAccount(account);
        setLoginPhone(phone);
        refetch();
        await beginLogin(account);
        return;
      }
      clearForm();
      setNotice(`${account.display_name} added.`);
      setAddApps(ADD_APPS_CLOSED);
      refetch();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setFormBusy(false);
    }
  }

  function finishLogin() {
    setSelected(null);
    resetLogin();
    setNotice(t("connections.login.connected"));
    setAddApps(ADD_APPS_CLOSED);
    refetch();
  }

  /**
   * Discord can skip the password entirely: the account is created with only
   * the sign-in mode and the QR ticket signs it in. Nothing is typed, so there
   * is no credential form to validate first.
   */
  async function connectWithQr() {
    if (!selected || !selectedInfo || !supportsQrLogin(selected)) return;
    setFormBusy(true);
    setError(null);
    setNotice(null);
    try {
      const account = await api.createAccount({
        source: selected,
        display_name: selectedInfo.label,
        credentials: { mode: activeMode },
      });
      upsertAccountCache(account);
      setQrReconnect(false);
      setQrAccount(account);
      refetch();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setFormBusy(false);
    }
  }

  /** The scan landed: the account is real now, so only the list needs a refill. */
  function finishQrLogin() {
    setQrAccount(null);
    setQrReconnect(false);
    setSelected(null);
    setCredentials({});
    setAddApps(ADD_APPS_CLOSED);
    refetch();
  }

  function cancelQrLogin() {
    const pending = qrAccount;
    const reconnecting = qrReconnect;
    setQrAccount(null);
    setQrReconnect(false);
    // A scan that never landed leaves a *new* account that can never connect.
    // An account that was already in the list is kept: cancelling a reconnect
    // must not delete it.
    if (pending && !reconnecting) {
      removeAccountCache(pending.id);
      void api.deleteAccount(pending.id).then(refetch).catch(refetch);
    }
    refetch();
  }

  function cancelLogin() {
    const pending = loginAccount;
    setSelected(null);
    resetLogin();
    // A half-finished sign-in leaves an account that can never connect. Drop it
    // instead of parking it in the list.
    if (pending) void api.deleteAccount(pending.id).then(refetch).catch(refetch);
    refetch();
  }

  /**
   * Instagram's private API is gone for good (it answers 404), so a failed
   * password login cannot be retried. The failed panel opens a separate import
   * step instead of mixing a session field into the password form.
   */
  function openSessionImport() {
    setImporting(true);
    setCredentials((current) => ({
      ...current,
      // The session still needs the username; keep what was typed, and fall
      // back to whatever the half-created account knows.
      username:
        (current.username ?? "").trim() ||
        loginAccount?.remote_account_id ||
        "",
      // A password would make Continue retry the dead login instead of
      // waiting for the session.
      password: "",
    }));
    setError(null);
    setLoginError(null);
  }

  /** Leaving the import step drops the half-created account, like Cancel did. */
  function cancelSessionImport() {
    setImporting(false);
    cancelLogin();
    setAddAppsNotice(null);
    setAddApps(addAppsLauncher());
  }

  /**
   * Importing keeps the same machinery as a password connect: the account is
   * created with `{ username, session, mode }`, the bridge starts from it and
   * the login endpoints finish whatever still needs a code. The account the
   * failed password attempt left behind can never connect, so it is deleted
   * first; `importing` stays on so a rejected session keeps this step (and its
   * one error line) on screen for another paste.
   */
  async function continueSessionImport() {
    if (!selected || !selectedInfo) return;
    if ((credentials.session ?? "").trim().length === 0) {
      setError("Paste the session first.");
      return;
    }
    const pending = loginAccount;
    setLoginAccount(null);
    setLogin(EMPTY_LOGIN_FLOW);
    setLoginError(null);
    setError(null);
    if (pending) {
      removeAccountCache(pending.id);
      try {
        await api.deleteAccount(pending.id);
      } catch {
        // A lingering dead account is better than blocking the import.
      }
    }
    await connect();
  }

  async function beginLogin(account: BridgeAccount) {
    setLoginBusy(true);
    setLoginError(null);
    try {
      const result = await api.startAccountLogin(account.id);
      const next = applyLoginResult(EMPTY_LOGIN_FLOW, result);
      setLogin(next);
      if (next.phase === "connected") {
        finishLogin();
        return;
      }
      if (next.phase === "error") {
        setLoginError(result.detail ?? t("connections.login.failed"));
      }
    } catch (cause) {
      setLoginError(describeError(cause));
    } finally {
      setLoginBusy(false);
    }
  }

  async function startLogin() {
    if (!loginAccount || loginBusy) return;
    await beginLogin(loginAccount);
  }

  async function verifyLogin() {
    if (!loginAccount || loginBusy) return;
    // One input serves both steps: the code pad and the 2FA password.
    const body = loginRequestFor(login, loginCode, loginCode);
    if (!body) {
      setLoginError(t("connections.login.code"));
      return;
    }
    setLoginBusy(true);
    setLoginError(null);
    try {
      const result = await api.verifyAccountLogin(loginAccount.id, body);
      const next = applyLoginResult(login, result);
      setLogin(next);
      if (next.phase === "connected") {
        finishLogin();
        return;
      }
      if (result.state === "code_invalid") {
        setLoginError(result.detail ?? t("connections.login.codeInvalid"));
        setLoginCode("");
      } else if (next.phase === "error") {
        setLoginError(result.detail ?? t("connections.login.failed"));
      }
    } catch (cause) {
      setLoginError(describeError(cause));
    } finally {
      setLoginBusy(false);
    }
  }

  /**
   * Reconnect. A Discord user account is not restarted: its stored blob is a
   * session token, and once Discord rejects it a start would replay the same
   * dead token. The QR sign-in mints a fresh one for the same account. Every
   * other source keeps the plain start, which is meaningful for a stored
   * session (WhatsApp) or a code login.
   */
  function reconnect(account: BridgeAccount) {
    if (reconnectNeedsLogin(account)) {
      // The QR sheet lives on the screen, so the window must close first.
      setAddApps(ADD_APPS_CLOSED);
      setQrReconnect(true);
      setQrAccount(account);
      return;
    }
    void act(account, "start");
  }

  async function act(account: BridgeAccount, action: "start" | "logout") {
    setBusy(`${account.id}:${action}`);
    setError(null);
    try {
      const updated =
        action === "start"
          ? await api.startAccount(account.id)
          : await api.logoutAccount(account.id);
      if (updated) upsertAccountCache(updated);
      else refetch();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(null);
    }
  }

  function confirmDelete(account: BridgeAccount) {
    dialog.show({
      title: `Delete ${account.display_name}?`,
      message: "Removes its chats and files from this server.",
      actions: [
        { label: "Cancel", cancel: true },
        {
          label: "Delete",
          destructive: true,
          onPress: () => {
            setBusy(`${account.id}:delete`);
            setError(null);
            void api
              .deleteAccount(account.id)
              .then(() => {
                removeAccountCache(account.id);
                refetch();
              })
              .catch((cause: unknown) => setError(describeError(cause)))
              .finally(() => setBusy(null));
          },
        },
      ],
    });
  }

  const whatsapp = realtime.whatsapp;
  const whatsappOn = whatsapp?.state === "connected";
  const panel = loginPanelFor(login);
  /** The server advertises a session field: importing one can actually work. */
  const canImportSession =
    selected === "instagram" &&
    fields.some((field) => field.name === "session");
  /** The login body: credential form, the session import step or the failure. */
  const loginStep = loginStepFor({
    started: loginAccount !== null,
    importing,
    flow: login,
  });
  const importError = loginError ?? error;

  /** One account row, shared by the page list and the manage body. */
  function renderAccount(account: BridgeAccount, index: number) {
    const working = busy?.startsWith(account.id) ?? false;
    const connected = account.status === "connected";
    return (
      <Reveal
        key={account.id}
        delay={Math.min(index, 4) * 35}
        distance={6}
        style={styles.account}
      >
        <View style={styles.accountTop}>
          <View
            style={[styles.dot, { backgroundColor: statusTone(account.status) }]}
          />
          <View style={styles.accountBody}>
            <AppText variant="body" style={styles.accountName}>
              {account.display_name}
            </AppText>
            <AppText variant="micro">
              {sourceLabel(account.source)}
              {connected ? "" : ` · ${accountStatusLabel(account.status)}`}
            </AppText>
          </View>
        </View>
        {account.last_error ? (
          <AppText variant="micro" color={colors.danger}>
            {account.last_error}
          </AppText>
        ) : null}
        <View style={styles.actions}>
          {connected ? (
            <TextButton
              onPress={() => void act(account, "logout")}
              disabled={working}
              color={colors.moss}
            >
              Log out
            </TextButton>
          ) : (
            <TextButton
              onPress={() => reconnect(account)}
              disabled={working || account.status === "connecting"}
            >
              Reconnect
            </TextButton>
          )}
          <TextButton
            onPress={() => confirmDelete(account)}
            disabled={working}
            color={colors.danger}
          >
            {working ? "Working…" : "Delete"}
          </TextButton>
        </View>
      </Reveal>
    );
  }

  /**
   * The saved-session step. It is its own screen, not a field in the password
   * form: a session is an alternative way in, not an optional extra. Continue
   * goes through the same connect machinery as a password sign-in.
   */
  const importBody = (
    <Reveal key="import-session" style={styles.form} distance={6}>
      <AppText variant="section">Import session</AppText>
      <AppText variant="micro">
        A saved session is what a signed-in Instagram client keeps instead of
        your password. If you have one exported from a client that is already
        signed in, paste the whole thing here. It stays encrypted on this
        server.
      </AppText>
      <Field
        label="Session"
        appearance="filled"
        value={credentials.session ?? ""}
        onChangeText={(value) =>
          setCredentials((current) => ({ ...current, session: value }))
        }
        placeholder="The saved session blob"
        hint="Multi-line is fine. Nothing is sent until you press Continue."
        multiline
        numberOfLines={6}
        textAlignVertical="top"
        style={styles.sessionInput}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!formBusy}
      />
      {importError ? <Notice tone="danger">{importError}</Notice> : null}
      <Button
        variant="signal"
        onPress={() => void continueSessionImport()}
        loading={formBusy}
        disabled={!supported}
      >
        <AppText variant="button" color={colors.accentInk}>
          {t("connections.login.continue")}
        </AppText>
      </Button>
      <TextButton
        onPress={cancelSessionImport}
        disabled={formBusy}
        color={colors.moss}
      >
        {t("connections.login.cancel")}
      </TextButton>
    </Reveal>
  );

  /**
   * The login body: the same panels the inline form used, unchanged. A login
   * that already has an account shows the code/password step; otherwise the
   * credential form (with Instagram's mode switch and Discord's QR link).
   */
  const loginBody =
    addApps.phase === "login" && selected && selectedInfo ? (
      loginStep === "import" ? (
        importBody
      ) : loginAccount ? (
        <Reveal key={`login-${loginAccount.id}`} style={styles.form} distance={6}>
          {panel.heading ? (
            <AppText variant="section">
              {panel.heading === "password"
                ? t("connections.login.password")
                : panel.heading === "failed"
                  ? "Sign-in failed"
                  : t("connections.login.code")}
            </AppText>
          ) : null}
          {/*
            * The detail is informational unless it *is* the error: a wrong
            * code already shows in the red bar, so printing it here too would
            * say the same thing twice.
            */}
          {login.phase !== "error" && login.detail && !loginError ? (
            <AppText variant="meta">{login.detail}</AppText>
          ) : login.phase !== "error" &&
            loginPhone &&
            loginAccount.source === "telegram" ? (
            <AppText variant="meta">
              {t("connections.login.codeHint", { phone: formatPhone(loginPhone) })}
            </AppText>
          ) : null}

          {panel.input ? (
            <View style={styles.loginForm}>
              {otpOffer && loginCode.length === 0 && login.phase !== "password" ? (
                <Reveal distance={4}>
                  <PressableScale
                    onPress={() => {
                      setLoginCode(otpOffer);
                      setOtpOffer(null);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Paste ${otpOffer}`}
                    containerStyle={styles.otpChipWrap}
                  >
                    <View style={styles.otpChip}>
                      <AppText variant="micro" color={colors.moss}>
                        Paste {otpOffer}
                      </AppText>
                    </View>
                  </PressableScale>
                </Reveal>
              ) : null}
              <Reveal distance={4}>
                <Field
                  label={
                    login.phase === "password"
                      ? t("connections.login.passwordHint")
                      : "Code"
                  }
                  appearance="filled"
                  value={loginCode}
                  onChangeText={(value) => {
                    setLoginCode(value);
                    // A typed code is never replaced by the chip.
                    if (value.length > 0) setOtpOffer(null);
                  }}
                  onFocus={() => {
                    if (login.phase === "password") return;
                    // No permission is involved; Android 12+ shows its own
                    // clipboard toast when the text is read.
                    void Clipboard.getStringAsync()
                      .then((text) => setOtpOffer(otpPasteOffer(text, loginCode)))
                      .catch(() => setOtpOffer(null));
                  }}
                  autoComplete={
                    login.phase === "password" ? "current-password" : "sms-otp"
                  }
                  textContentType={
                    login.phase === "password" ? "password" : "oneTimeCode"
                  }
                  keyboardType={
                    login.phase === "password" ? "default" : "number-pad"
                  }
                  secureTextEntry={login.phase === "password"}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!loginBusy}
                />
              </Reveal>
              <Reveal delay={fieldDelay(1)} distance={4}>
                <Button
                  variant="signal"
                  onPress={() => void verifyLogin()}
                  loading={loginBusy}
                >
                  <AppText variant="button" color={colors.accentInk}>
                    {t("connections.login.verify")}
                  </AppText>
                </Button>
              </Reveal>
            </View>
          ) : panel.importSession ? (
            <View style={styles.fieldGroup}>
              {canImportSession ? (
                <>
                  <AppText variant="micro">
                    Instagram's password sign-in no longer works. If you have a
                    saved session from a logged-in Instagram account, import it
                    instead.
                  </AppText>
                  <Button variant="signal" onPress={openSessionImport}>
                    <AppText variant="button" color={colors.accentInk}>
                      Import session
                    </AppText>
                  </Button>
                </>
              ) : (
                <AppText variant="micro">
                  Instagram cannot be linked right now: its private API is
                  gone, and this server does not support importing a session
                  yet.
                </AppText>
              )}
            </View>
          ) : panel.resend ? (
            <Button
              variant="signal"
              onPress={() => void startLogin()}
              loading={loginBusy}
            >
              <AppText variant="button" color={colors.accentInk}>
                {t("connections.login.sendCode")}
              </AppText>
            </Button>
          ) : null}

          {loginError ? <Notice tone="danger">{loginError}</Notice> : null}

          <TextButton
            onPress={backAddApps}
            disabled={loginBusy}
            color={colors.moss}
          >
            {t("connections.login.cancel")}
          </TextButton>
        </Reveal>
      ) : (
        <Reveal
          key={`source-${selected}`}
          style={styles.form}
          delay={120}
          distance={8}
          duration={260}
        >
          {/*
            * One explanation, not two: the Instagram `limit` already carries
            * the honest line about password sign-in, and the old extra block
            * printed the same sentence again.
            */}
          <Reveal delay={fieldDelay(0)} distance={4}>
            <AppText variant="micro">
              {selected === "instagram" && !canImportSession
                ? "Instagram cannot be linked right now: its private API is gone, and this server does not support importing a session yet."
                : sourceMeta(selected).limit}
            </AppText>
          </Reveal>

          {requiredFields.length > 0 ? (
            <View style={styles.fieldGroup}>
              <AppText variant="label">Required</AppText>
              {requiredFields.map((field, index) => (
                <Reveal key={field.name} delay={fieldDelay(index)} distance={4}>
                  <CredentialInput
                    field={field}
                    value={credentials[field.name] ?? ""}
                    onChange={(value) =>
                      setCredentials((current) => ({
                        ...current,
                        [field.name]: value,
                      }))
                    }
                    editable={!formBusy}
                  />
                </Reveal>
              ))}
            </View>
          ) : null}

          {optionalFields.length > 0 ? (
            <View style={styles.fieldGroup}>
              <AppText variant="label">Optional</AppText>
              {optionalFields.map((field, index) => (
                <Reveal
                  key={field.name}
                  delay={fieldDelay(requiredFields.length + index)}
                  distance={4}
                >
                  <CredentialInput
                    field={field}
                    value={credentials[field.name] ?? ""}
                    onChange={(value) =>
                      setCredentials((current) => ({
                        ...current,
                        [field.name]: value,
                      }))
                    }
                    editable={!formBusy}
                  />
                </Reveal>
              ))}
            </View>
          ) : null}

          {error ? <Notice tone="danger">{error}</Notice> : null}

          {supportsQrLogin(selected) ? (
            <TextButton
              onPress={() => void connectWithQr()}
              disabled={formBusy}
              color={colors.moss}
            >
              Connect with a QR code
            </TextButton>
          ) : null}
          <TextButton
            onPress={backAddApps}
            disabled={formBusy}
            color={colors.moss}
          >
            {t("connections.login.cancel")}
          </TextButton>
        </Reveal>
      )
    ) : null;

  /** The manage body: the accounts already on a source, plus "Add another". */
  const manageBody =
    addApps.phase === "manage" && addApps.source ? (
      <View style={styles.form}>
        {accountsForSource(accounts, addApps.source).length === 0 ? (
          <AppText variant="meta">Nothing connected yet.</AppText>
        ) : (
          accountsForSource(accounts, addApps.source).map((account, index) =>
            renderAccount(account, index),
          )
        )}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Button
          variant="signal"
          onPress={() => openLoginFromManage(addApps.source as Source)}
        >
          <AppText variant="button" color={colors.accentInk}>
            Add another
          </AppText>
        </Button>
      </View>
    ) : null;

  const windowFooter =
    addApps.phase === "login" &&
    selected &&
    selectedInfo &&
    !loginAccount &&
    !importing ? (
      <Button
        variant="signal"
        onPress={() => void connect()}
        loading={formBusy}
        disabled={!supported}
      >
        <AppText variant="button" color={colors.accentInk}>
          {t("connections.login.continue")}
        </AppText>
      </Button>
    ) : null;

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label="Back"
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="section">Accounts</AppText>
      </View>
      <Rule />

      <ScrollView
        contentContainerStyle={[
          styles.content,
          // The login code and credential fields live at the bottom of the
          // form; a plain ScrollView would otherwise end under the keys.
          { paddingBottom: styles.content.paddingBottom + keyboardInset },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {!supported ? (
          <Notice tone="warn">This server only supports WhatsApp.</Notice>
        ) : null}
        {!sourcesSupported ? (
          <Notice tone="warn">Using default fields.</Notice>
        ) : null}
        {accountsError ? (
          <Notice tone="danger">{describeError(accountsError)}</Notice>
        ) : null}
        {sourcesError ? (
          <Notice tone="danger">{describeError(sourcesError)}</Notice>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {notice ? <Notice tone="plain">{notice}</Notice> : null}

        <Section title="WhatsApp">
          <AppText variant="body">
            {whatsappOn
              ? whatsapp?.phone_number
                ? formatPhone(whatsapp.phone_number)
                : "Linked"
              : whatsapp?.state === "pairing"
                ? "Waiting for the scan…"
                : "Not linked"}
          </AppText>
          <Button variant="signal" onPress={() => router.push("/(app)/connect")}>
            <AppText variant="button" color={colors.accentInk}>
              {whatsappOn ? "Manage WhatsApp" : "Pair WhatsApp"}
            </AppText>
          </Button>
        </Section>

        <Rule />

        <Section title="Apps">
          {accounts.length === 0 ? (
            <AppText variant="meta">Nothing connected yet.</AppText>
          ) : (
            accounts.map((account, index) => renderAccount(account, index))
          )}
        </Section>

        <Rule />

        <Section title={t("chat.connectSource")}>
          {/*
           * One trigger instead of the old inline grid: the button is measured
           * in the window and morphs into the full-screen Add-apps launcher.
           */}
          <View ref={addAppsTrigger} collapsable={false}>
            <PressableScale
              onPress={openAddApps}
              accessibilityRole="button"
              accessibilityLabel="Add app"
              containerStyle={styles.addAppWrap}
            >
              <View style={styles.addApp}>
                <View style={styles.addAppWell}>
                  <AppText style={styles.addAppPlus}>+</AppText>
                </View>
                <View style={styles.addAppCopy}>
                  <AppText variant="body" style={styles.addAppTitle}>
                    Add app
                  </AppText>
                  <AppText variant="micro" numberOfLines={1}>
                    Telegram, Discord, Slack, Matrix, Instagram, Facebook
                  </AppText>
                </View>
                <Icon name="chevronRight" size={16} color={colors.moss} />
              </View>
            </PressableScale>
          </View>
        </Section>

        <View style={styles.footer}>
          <TextButton onPress={() => router.push("/(app)/settings")} color={colors.moss}>
            Settings
          </TextButton>
        </View>
      </ScrollView>

      <AddAppsWindow
        phase={addApps.phase}
        source={addApps.source}
        anchor={addAppsAnchor}
        direct={addAppsDirect}
        accounts={accounts}
        sources={sources}
        whatsappConnected={whatsappOn}
        supported={supported}
        notice={addAppsNotice}
        busy={formBusy || loginBusy}
        onClose={closeAddApps}
        onBack={backAddApps}
        onPick={pickSource}
        footer={windowFooter}
      >
        {manageBody ?? loginBody}
      </AddAppsWindow>

      <AccountQrSheet
        account={qrAccount}
        onConnected={finishQrLogin}
        onCancel={cancelQrLogin}
      />
    </Screen>
  );
}

function CredentialInput({
  field,
  value,
  onChange,
  editable,
}: {
  field: CredentialField;
  value: string;
  onChange: (value: string) => void;
  editable: boolean;
}) {
  const secure = field.type === "password";
  return (
    <Field
      label={field.label}
      appearance="filled"
      value={value}
      onChangeText={onChange}
      placeholder={field.placeholder ?? undefined}
      hint={field.help ?? undefined}
      secureTextEntry={secure}
      autoCapitalize="none"
      autoCorrect={false}
      editable={editable}
      keyboardType={field.type === "url" ? "url" : field.type === "number" ? "numeric" : "default"}
    />
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    minHeight: 54,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 40,
    gap: 18,
  },
  section: { gap: 8 },
  sectionBody: { gap: 12 },
  account: {
    gap: 8,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.rule,
  },
  accountTop: { flexDirection: "row", alignItems: "flex-start", gap: 9 },
  accountBody: { flex: 1, gap: 2 },
  accountName: { fontFamily: fonts.uiMedium },
  dot: { width: 7, height: 7, borderRadius: 4, marginTop: 5 },
  actions: { flexDirection: "row", gap: 18, alignItems: "center" },
  form: { gap: 16, paddingTop: 6 },
  fieldGroup: { gap: 12 },
  loginForm: { gap: 16 },
  sessionInput: { minHeight: 132, paddingVertical: 10 },
  otpChipWrap: { alignSelf: "flex-start" },
  otpChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
    backgroundColor: colors.raised,
  },
  footer: { paddingTop: 4 },
  addAppWrap: { width: "100%" },
  addApp: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
    backgroundColor: colors.raised,
  },
  addAppWell: {
    width: 40,
    height: 40,
    borderRadius: radius.card,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.paper,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
  },
  addAppPlus: {
    fontFamily: fonts.display,
    fontSize: 24,
    lineHeight: 28,
    color: colors.moss,
  },
  addAppCopy: { flex: 1, gap: 2 },
  addAppTitle: { fontFamily: fonts.uiMedium },
});
