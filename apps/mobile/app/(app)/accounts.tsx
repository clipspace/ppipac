//Co-created by ai DeepSeek V4.1 Flash 1017
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";
import {
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";

import { AccountQrSheet } from "@/components/account-qr-sheet";
import { AddAppsWindow } from "@/components/add-apps-window";
import { CaptchaSheet, captchaAvailable } from "@/components/captcha-sheet";
import { OfflineBanner } from "@/components/offline-banner";
import {
  InstagramLoginSheet,
  instagramBrowserAvailable,
} from "@/components/instagram-login-sheet";
import {
  DiscordLoginSheet,
  discordBrowserAvailable,
  type DiscordConnectOutcome,
} from "@/components/discord-login-sheet";
import {
  SlackLoginSheet,
  slackBrowserAvailable,
  type SlackConnectOutcome,
} from "@/components/slack-login-sheet";
import {
  SnapchatLoginSheet,
  snapchatBrowserAvailable,
  type SnapchatConnectOutcome,
} from "@/components/snapchat-login-sheet";
import { TabSwipe } from "@/components/tab-swipe";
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
import { SourceGlyph } from "@/components/ui/source-glyph";
import {
  accountDisplayError,
  accountRowAction,
  isTimeoutFailure,
} from "@/lib/accounts-copy";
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
import { pairingDeviceLabel, pairingPhoneLabel } from "@/lib/pairing";
import { isExperimentalSource } from "@/lib/source-brand";
import {
  accountStatusLabel,
  accountsForSource,
  applyLoginResult,
  buildAccountCredentials,
  credentialFields,
  EMPTY_LOGIN_FLOW,
  firstMissingCredential,
  loginFailureNote,
  loginFormFields,
  loginPanelFor,
  loginRequestFor,
  loginWaitsForCaptcha,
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
import { captchaPendingGone, captchaSubmitFeedback } from "@/lib/captcha";
import {
  instagramAccountCredentials,
  instagramLoginMessage,
  instagramSessionError,
  type InstagramWebSession,
} from "@/lib/instagram-session";
import {
  discordAccountCredentials,
  discordAccountFailure,
  discordLoginCodeMessage,
  discordSessionError,
  discordUserIdFromToken,
  type DiscordWebSession,
} from "@/lib/discord-session";
import {
  slackAccountCredentials,
  slackAccountFailure,
  slackSessionError,
  type SlackWebSession,
} from "@/lib/slack-session";
import {
  SNAPCHAT_DEFAULT_LOGIN_CONFIG,
  shouldDeletePendingSnapchatAccount,
  snapchatAccountFailure,
  snapchatLoginCodeMessage,
  snapchatLoginConfig,
  snapchatSessionError,
  snapchatVerifyRequest,
  type SnapchatLoginConfig,
  type SnapchatWebSession,
} from "@/lib/snapchat-session";
import { useRealtime } from "@/lib/realtime";
import { isSmsEnabled } from "@/lib/sms";
import { colors, fonts, radius } from "@/lib/theme";
import { useKeyboardInset } from "@/lib/use-keyboard";
import {
  isWhatsAppConnected,
  isWhatsAppLinked,
  whatsappUiState,
} from "@/lib/whatsapp-status";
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
  if (status === "connecting" || status === "reconnecting") return colors.moss;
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
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  /** The captcha browser is open over the login step. */
  const [captchaOpen, setCaptchaOpen] = useState(false);
  /** Instagram's own sign-in page is open over the form. */
  const [instagramOpen, setInstagramOpen] = useState(false);
  /** Discord's own sign-in page is open over the form. */
  const [discordOpen, setDiscordOpen] = useState(false);
  /** Discord manual password/token/captcha fallback instead of the browser flow. */
  const [discordManual, setDiscordManual] = useState(false);
  /** Slack's own sign-in page is open over the form. */
  const [slackOpen, setSlackOpen] = useState(false);
  /** Slack manual token/cookie fallback instead of the browser flow. */
  const [slackManual, setSlackManual] = useState(false);
  /** Snapchat's own sign-in page is open over the form. */
  const [snapchatOpen, setSnapchatOpen] = useState(false);
  /** The account the Snapchat browser is signing in (new or relogin). */
  const [snapchatAccount, setSnapchatAccount] = useState<BridgeAccount | null>(null);
  /** Reconnecting an existing Snapchat account: cancelling keeps it. */
  const [snapchatReconnect, setSnapchatReconnect] = useState(false);
  /** Verify request was sent; a timeout/network failure may have completed login. */
  const [snapchatVerifyAttempted, setSnapchatVerifyAttempted] = useState(false);
  /** Server explicitly rejected the cookies, so a new pending row can be dropped. */
  const [snapchatClearRejection, setSnapchatClearRejection] = useState(false);
  /** Login URL/UA/domains from Snapchat's login/start handshake. */
  const [snapchatConfig, setSnapchatConfig] = useState<SnapchatLoginConfig>(() => ({
    ...SNAPCHAT_DEFAULT_LOGIN_CONFIG,
    cookieDomains: [...SNAPCHAT_DEFAULT_LOGIN_CONFIG.cookieDomains],
  }));
  const [loginPhone, setLoginPhone] = useState("");
  /** A QR sign-in needs an account first; it stays here while the sheet polls. */
  const [qrAccount, setQrAccount] = useState<BridgeAccount | null>(null);
  /** Reconnecting an existing account: cancelling keeps it instead of deleting. */
  const [qrReconnect, setQrReconnect] = useState(false);
  /** An existing row being signed in again; a password login replaces it after success. */
  const [reloginAccount, setReloginAccount] = useState<BridgeAccount | null>(null);
  /** The full-screen window: closed → launcher → login/manage → back. */
  const [addApps, setAddApps] = useState<AddAppsState>(ADD_APPS_CLOSED);
  const [addAppsAnchor, setAddAppsAnchor] = useState<Rect | null>(null);
  /** A `?source=` deep link fades in; a button press morphs. */
  const [addAppsDirect, setAddAppsDirect] = useState(false);
  const [addAppsNotice, setAddAppsNotice] = useState<string | null>(null);
  /** This phone is the SMS gateway; refreshed when the screen regains focus. */
  const [smsConnected, setSmsConnected] = useState(false);
  const addAppsTrigger = useRef<ComponentRef<typeof View>>(null);
  /** Android edge-to-edge does not resize for the IME; see `useKeyboardInset`. */
  const keyboardInset = useKeyboardInset();

  const selectedInfo = useMemo(
    () => sources.find((source) => source.id === selected) ?? null,
    [selected, sources],
  );

  /** "Add apps" opens this screen with the tapped source in the route. */
  const routeSource = sourceFromRouteParam(params.source, [
    "sms",
    ...sources.map((source) => source.id),
  ]);
  const appliedRouteSource = useRef<Source | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void isSmsEnabled().then((value) => {
        if (active) setSmsConnected(value);
      });
      return () => {
        active = false;
      };
    }, []),
  );

  /**
   * The bridge still understands both Instagram modes, but the app only offers
   * the personal path now: Jachym does not want the Graph API pushed.
   */
  const activeMode = selected ? signInModeFor(selected) : "user";

  const fields = selectedInfo
    ? loginFormFields(
        credentialFields(selectedInfo.credential_fields, activeMode),
        selected ?? undefined,
        {
          includeDiscordToken: selected === "discord" && discordManual,
        },
      )
    : [];
  // The session field has its own import step and Discord's legacy token is
  // no longer offered, so neither reads as an optional extra next to the
  // password.
  //
  // Instagram's password path only answers 404 now, so the browser is the
  // only personal sign-in: the password field would be a dead end. The
  // username is not asked for either: the browser session already identifies
  // the account, and the bridge resolves the handle from the cookies.
  const browserOnly =
    selected === "instagram" && activeMode === "user";
  const discordBrowserMode =
    selected === "discord" && activeMode === "user" && !discordManual;
  const slackBrowserMode =
    selected === "slack" && activeMode === "user" && !slackManual;
  const snapchatBrowserMode =
    selected === "snapchat" && activeMode === "user";
  const formFields = fields.filter(
    (field) =>
      !(
        browserOnly &&
        (field.name === "password" || field.name === "username")
      ) &&
      !(
        discordBrowserMode &&
        (field.name === "username" ||
          field.name === "password" ||
          field.name === "user_token")
      ) &&
      !(
        slackBrowserMode &&
        (field.name === "user_token" || field.name === "cookie")
      ) &&
      !snapchatBrowserMode,
  );
  const requiredFields = formFields.filter((field) => field.required);
  const optionalFields = formFields.filter((field) => !field.required);

  function resetLogin() {
    setLoginAccount(null);
    setLogin(EMPTY_LOGIN_FLOW);
    setLoginCode("");
    setLoginBusy(false);
    setLoginError(null);
    setCaptchaOpen(false);
    setInstagramOpen(false);
    setDiscordOpen(false);
    setDiscordManual(false);
    setSlackOpen(false);
    setSlackManual(false);
    setSnapchatOpen(false);
    setSnapchatAccount(null);
    setSnapchatReconnect(false);
    setSnapchatVerifyAttempted(false);
    setSnapchatClearRejection(false);
    setSnapchatConfig({
      ...SNAPCHAT_DEFAULT_LOGIN_CONFIG,
      cookieDomains: [...SNAPCHAT_DEFAULT_LOGIN_CONFIG.cookieDomains],
    });
    setLoginPhone("");
    setReloginAccount(null);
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
    if (routeSource === "sms") {
      setAddApps(ADD_APPS_CLOSED);
      router.push("/(app)/sms-setup");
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
      source === "sms" ||
      (supported && sources.some((entry) => entry.id === source));
    if (!available) {
      setAddAppsNotice(t("accounts.sourceUnavailable", { source: sourceLabel(source) }));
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
    if (source === "sms") {
      // SMS is this phone, not a bridge account: permissions, gateway
      // registration and history import live on their own screen.
      closeAddApps();
      router.push("/(app)/sms-setup");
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
      setError(t("accounts.fieldRequired", { field: missing.label }));
      return;
    }
    const phone = (credentials.phone ?? "").trim();
    setFormBusy(true);
    setError(null);
    setNotice(null);
    const replacing =
      reloginAccount && reloginAccount.source === selected ? reloginAccount : null;
    const discordTokenOnly =
      selected === "discord" &&
      activeMode === "user" &&
      Boolean((credentials.user_token ?? "").trim()) &&
      !(credentials.username ?? "").trim() &&
      !(credentials.password ?? "").trim();
    try {
      const account = await api.createAccount({
        source: selected,
        display_name: replacing?.display_name ?? selectedInfo.label,
        credentials: buildAccountCredentials(
          selectedInfo.credential_fields,
          credentials,
          activeMode,
        ),
      });
      upsertAccountCache(account);
      // The password is dropped once it has been used; the login step keeps
      // its own state.
      setCredentials({});
      // Slack manual fallback: a rejected token/cookie comes back as an
      // account in error. Remove the dead row and show a friendly sentence
      // instead of leaving a broken account in the list.
      if (selected === "slack" && account.status === "error") {
        const message = slackAccountFailure(account) ?? t("slack.sessionRejected");
        removeAccountCache(account.id);
        void api.deleteAccount(account.id).then(refetch).catch(refetch);
        setError(message);
        refetch();
        return;
      }
      if (discordTokenOnly && account.status === "error") {
        const message =
          discordAccountFailure(account) ?? t("discord.sessionRejected");
        removeAccountCache(account.id);
        void api.deleteAccount(account.id).then(refetch).catch(refetch);
        setError(message);
        refetch();
        return;
      }
      if (
        selected !== "slack" &&
        supportsInteractiveLogin(selected) &&
        activeMode === "user" &&
        (account.status === "connecting" || account.status === "error")
      ) {
        // The account exists but still needs a code (Telegram) or the 2FA code
        // Discord/Instagram asks for. An `error` lands here too: the failed
        // start must not hide the step that can still finish the sign-in.
        setLoginAccount(account);
        setLoginPhone(phone);
        refetch();
        await beginLogin(account);
        return;
      }
      retireReplacedAccount(replacing, account.id);
      clearForm();
      setNotice(t("accounts.accountAdded", { account: account.display_name }));
      setAddApps(ADD_APPS_CLOSED);
      refetch();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setFormBusy(false);
    }
  }

  /**
   * A dead account that never connected (no remote id, e.g. an abandoned QR
   * add) is removed once its replacement has signed in. Rows with a remote id
   * may have chats, so they are kept until a server-side credential update can
   * overwrite the same account instead.
   */
  function retireReplacedAccount(
    replaced: BridgeAccount | null,
    replacementId?: string,
  ) {
    if (
      !replaced ||
      replaced.id === replacementId ||
      replaced.remote_account_id !== null
    ) {
      return;
    }
    removeAccountCache(replaced.id);
    void api.deleteAccount(replaced.id).then(refetch).catch(refetch);
  }

  function finishLogin() {
    const finished = loginAccount;
    const replaced = reloginAccount;
    setSelected(null);
    resetLogin();
    setNotice(t("connections.login.connected"));
    setAddApps(ADD_APPS_CLOSED);
    retireReplacedAccount(replaced, finished?.id);
    refetch();
  }

  /**
   * Discord can skip the password entirely: the account is created with only
   * the sign-in mode and the QR ticket signs it in. Nothing is typed, so there
   * is no credential form to validate first.
   */
  async function connectWithQr() {
    if (!selected || !selectedInfo || !supportsQrLogin(selected)) return;
    // An existing Discord account keeps its id here: QR completion overwrites
    // its stored token on the same account through the server login callback.
    if (reloginAccount && reloginAccount.source === "discord") {
      setError(null);
      setNotice(null);
      setQrReconnect(true);
      setQrAccount(reloginAccount);
      return;
    }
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

  /**
   * Open Discord's own page. The browser handles login, hCaptcha and any
   * verification, then captures the session token; the manual password/captcha
   * or token form stays as fallback.
   */
  function openDiscordLogin(account?: BridgeAccount) {
    if (account) {
      prepareSource("discord");
      setReloginAccount(account);
      setAddAppsAnchor(null);
      setAddAppsDirect(true);
      setAddApps({ phase: "login", source: "discord" });
    } else if (selected !== "discord") {
      prepareSource("discord");
    }
    setDiscordManual(false);
    setError(null);
    setDiscordOpen(true);
  }

  /**
   * Open Instagram's own page. Nothing is asked for first: the browser session
   * identifies the account, and the bridge resolves the username from it.
   * From an account row it also opens the login step so the result is shown.
   */
  function openInstagramLogin(account?: BridgeAccount) {
    if (!instagramBrowserAvailable) {
      setError(t("instagram.unavailable"));
      return;
    }
    if (account) {
      prepareSource("instagram");
      setReloginAccount(account);
      setAddAppsAnchor(null);
      setAddAppsDirect(true);
      setAddApps({ phase: "login", source: "instagram" });
    }
    setError(null);
    setInstagramOpen(true);
  }

  /**
   * Open Slack's own page. The workspace screen comes first; the browser then
   * captures `xoxc` + `d`, and manual token/cookie paste stays as fallback.
   */
  function openSlackLogin(account?: BridgeAccount) {
    if (account) {
      prepareSource("slack");
      setReloginAccount(account);
      setAddAppsAnchor(null);
      setAddAppsDirect(true);
      setAddApps({ phase: "login", source: "slack" });
    } else if (selected !== "slack") {
      prepareSource("slack");
    }
    setSlackManual(false);
    setError(null);
    setSlackOpen(true);
  }

  /**
   * Open Snapchat's own sign-in page. A new account is created empty first so
   * the server can return the login handshake (`browser_required` with URL, UA
   * and cookie domains), then the WebView captures cookies and login/verify
   * finishes the connection. An existing account reuses its id so its stored
   * row is refreshed instead of duplicated.
   */
  async function openSnapchatLogin(account?: BridgeAccount) {
    if (!snapchatBrowserAvailable) {
      setError(t("snapchat.unavailable"));
      return;
    }
    const existing =
      account ??
      (reloginAccount?.source === "snapchat" ? reloginAccount : null);
    if (existing) {
      prepareSource("snapchat");
      setReloginAccount(existing);
      setAddAppsAnchor(null);
      setAddAppsDirect(true);
      setAddApps({ phase: "login", source: "snapchat" });
    } else if (selected !== "snapchat") {
      prepareSource("snapchat");
    }
    setSnapchatReconnect(Boolean(existing));
    setSnapchatVerifyAttempted(false);
    setSnapchatClearRejection(false);
    setSnapchatConfig({
      ...SNAPCHAT_DEFAULT_LOGIN_CONFIG,
      cookieDomains: [...SNAPCHAT_DEFAULT_LOGIN_CONFIG.cookieDomains],
    });
    setError(null);
    setNotice(null);
    setFormBusy(true);
    let pending: BridgeAccount | null = existing;
    let createdNew = false;
    try {
      if (!pending) {
        const displayName = selectedInfo?.label ?? sourceLabel("snapchat");
        pending = await api.createAccount({
          source: "snapchat",
          display_name: displayName,
          credentials: {},
        });
        createdNew = true;
        upsertAccountCache(pending);
        setSnapchatAccount(pending);
        refetch();
      }
      const start = await api.startAccountLogin(pending.id);
      if (start.state === "connected") {
        setNotice(
          t("accounts.accountAdded", { account: pending.display_name }),
        );
        clearForm();
        setAddApps(ADD_APPS_CLOSED);
        refetch();
        return;
      }
      if (start.state !== "browser_required") {
        const message =
          snapchatLoginCodeMessage(start.code) ??
          start.detail ??
          snapchatAccountFailure(pending) ??
          t("snapchat.sessionRejected");
        if (createdNew) {
          removeAccountCache(pending.id);
          void api.deleteAccount(pending.id).then(refetch).catch(refetch);
          setSnapchatAccount(null);
        }
        setError(message);
        refetch();
        return;
      }
      setSnapchatAccount(pending);
      setSnapchatConfig(snapchatLoginConfig(start));
      setSnapchatOpen(true);
    } catch (cause) {
      if (createdNew && pending) {
        removeAccountCache(pending.id);
        void api.deleteAccount(pending.id).then(refetch).catch(refetch);
        setSnapchatAccount(null);
      }
      // A timed-out createAccount has no id to clean up; refetch so any row
      // the server managed to create is visible instead of blind-retrying.
      if (isTimeoutFailure(cause)) {
        setError(t("accounts.stillConnecting"));
        refetch();
      } else {
        setError(snapchatSessionError(cause) ?? describeError(cause));
      }
    } finally {
      setFormBusy(false);
    }
  }

  /** Leave the refused QR sheet and offer Discord's password path instead. */
  function usePasswordInsteadOfQr() {
    const pending = qrAccount;
    const reconnecting = qrReconnect;
    setQrAccount(null);
    setQrReconnect(false);
    if (pending && !reconnecting) {
      removeAccountCache(pending.id);
      void api.deleteAccount(pending.id).then(refetch).catch(refetch);
    }
    // "Use password instead" leaves QR for the manual password/captcha form.
    openDiscordLogin(reconnecting && pending ? pending : undefined);
    setDiscordManual(true);
    setDiscordOpen(false);
    setError(null);
    refetch();
  }

  /**
   * The browser produced a web session: create the account with the cookies
   * instead of a password, then run the same login step. The cookies stay in
   * this request; the bridge replaces them with a serialized session.
   */
  async function connectWithInstagramSession(session: InstagramWebSession) {
    const replacing =
      reloginAccount && reloginAccount.source === "instagram"
        ? reloginAccount
        : null;
    if (!selectedInfo && !replacing) return;
    setFormBusy(true);
    setError(null);
    setNotice(null);
    try {
      const account = await api.createAccount({
        source: "instagram",
        display_name:
          replacing?.display_name ??
          selectedInfo?.label ??
          sourceLabel("instagram"),
        credentials: instagramAccountCredentials(credentials.username, session),
      });
      upsertAccountCache(account);
      // The cookies are dropped once they are in the request; the login step
      // keeps its own state.
      setCredentials({});
      // The login step is what turns the cookies into a real session, so it
      // runs for every answer the server gives (a refusal is shown there).
      setLoginAccount(account);
      setLoginPhone("");
      refetch();
      await beginLogin(account);
    } catch (cause) {
      if (isTimeoutFailure(cause)) {
        setError(t("accounts.stillConnecting"));
        refetch();
      } else {
        setError(instagramSessionError(cause) ?? describeError(cause));
      }
    } finally {
      setFormBusy(false);
    }
  }

  /**
   * The Slack browser produced a session: create the account with the token
   * and `d` cookie, clean up a rejected attempt, and close on success. The
   * returned outcome lets the sheet keep showing a rejected-session message.
   */
  async function connectWithSlackSession(
    session: SlackWebSession,
  ): Promise<SlackConnectOutcome> {
    const replacing =
      reloginAccount && reloginAccount.source === "slack"
        ? reloginAccount
        : null;
    if (!selectedInfo && !replacing) {
      return { ok: false, error: t("slack.notSignedIn") };
    }
    setFormBusy(true);
    setError(null);
    setNotice(null);
    try {
      const workspaceName = (
        session.workspaceName ??
        session.workspace ??
        ""
      ).trim();
      const displayName =
        replacing?.display_name ??
        (workspaceName || selectedInfo?.label || sourceLabel("slack"));
      if (!replacing && workspaceName) {
        const names = new Set(
          [workspaceName, session.workspace, session.teamId]
            .filter((value): value is string => Boolean(value && value.trim()))
            .map((value) => value.trim().toLowerCase()),
        );
        const duplicate = accounts.find(
          (account) =>
            account.source === "slack" &&
            names.has(account.display_name.trim().toLowerCase()),
        );
        if (duplicate) {
          const message = t("slack.alreadyConnected");
          setError(message);
          return { ok: false, error: message };
        }
      }
      const account = await api.createAccount({
        source: "slack",
        display_name: displayName,
        credentials: slackAccountCredentials(session),
      });
      upsertAccountCache(account);
      setCredentials({});
      if (account.status === "error") {
        const message =
          slackAccountFailure(account) ?? t("slack.sessionRejected");
        removeAccountCache(account.id);
        void api.deleteAccount(account.id).then(refetch).catch(refetch);
        setError(message);
        refetch();
        return { ok: false, error: message };
      }
      retireReplacedAccount(replacing, account.id);
      clearForm();
      setNotice(t("accounts.accountAdded", { account: displayName }));
      setAddApps(ADD_APPS_CLOSED);
      setSlackOpen(false);
      refetch();
      return { ok: true };
    } catch (cause) {
      if (isTimeoutFailure(cause)) {
        const message = t("accounts.stillConnecting");
        setError(message);
        refetch();
        return { ok: false, error: message };
      }
      const message = slackSessionError(cause) ?? describeError(cause);
      setError(message);
      return { ok: false, error: message };
    } finally {
      setFormBusy(false);
    }
  }

  /**
   * The Snapchat browser produced cookies: send them once to login/verify.
   * The server validates them in a throwaway Chromium context and stores the
   * encrypted session; a refused session stays in the sheet with its reason.
   */
  async function connectWithSnapchatSession(
    session: SnapchatWebSession,
  ): Promise<SnapchatConnectOutcome> {
    const account = snapchatAccount;
    if (!account) {
      return { ok: false, error: t("snapchat.notSignedIn") };
    }
    setFormBusy(true);
    setError(null);
    setNotice(null);
    // Keep a new account if this verify times out or fails mid-request: the
    // server may have completed login. A clear `state:"error"` reply flips
    // this back so cancelling a rejected attempt can clean up the row.
    setSnapchatVerifyAttempted(true);
    setSnapchatClearRejection(false);
    try {
      const result = await api.verifyAccountLogin(
        account.id,
        snapchatVerifyRequest(session),
      );
      if (result.state !== "connected") {
        setSnapchatClearRejection(true);
        const message =
          snapchatLoginCodeMessage(result.code) ??
          result.detail ??
          t("snapchat.sessionRejected");
        setError(message);
        if (snapchatReconnect) refetch();
        return { ok: false, error: message };
      }
      const displayName =
        snapchatReconnect && reloginAccount
          ? reloginAccount.display_name
          : account.display_name;
      setNotice(
        snapchatReconnect
          ? t("connections.login.connected")
          : t("accounts.accountAdded", { account: displayName }),
      );
      setSnapchatOpen(false);
      clearForm();
      setAddApps(ADD_APPS_CLOSED);
      refetch();
      return { ok: true };
    } catch (cause) {
      if (isTimeoutFailure(cause)) {
        const message = t("accounts.stillConnecting");
        setError(message);
        refetch();
        return { ok: false, error: message };
      }
      const message = snapchatSessionError(cause) ?? describeError(cause);
      setError(message);
      return { ok: false, error: message };
    } finally {
      setFormBusy(false);
    }
  }

  /**
   * The Discord browser produced a session token: create the account with
   * `{mode:"user", user_token}`, remove a rejected attempt, and close on
   * success. The returned outcome keeps a rejected session in the sheet.
   */
  async function connectWithDiscordSession(
    session: DiscordWebSession,
  ): Promise<DiscordConnectOutcome> {
    const replacing =
      reloginAccount && reloginAccount.source === "discord"
        ? reloginAccount
        : null;
    if (!selectedInfo && !replacing) {
      return { ok: false, error: t("discord.notSignedIn") };
    }
    setFormBusy(true);
    setError(null);
    setNotice(null);
    try {
      const userId = discordUserIdFromToken(session.token);
      const displayName =
        replacing?.display_name ??
        selectedInfo?.label ??
        sourceLabel("discord");
      if (!replacing && userId) {
        const duplicate = accounts.find(
          (account) =>
            account.source === "discord" &&
            account.mode !== "bot" &&
            account.remote_account_id === userId,
        );
        if (duplicate) {
          const message = t("discord.alreadyConnected");
          setError(message);
          return { ok: false, error: message };
        }
      }
      const account = await api.createAccount({
        source: "discord",
        display_name: displayName,
        credentials: discordAccountCredentials(session),
      });
      upsertAccountCache(account);
      setCredentials({});
      const knownIds = Boolean(userId || account.remote_account_id);
      const duplicate = accounts.find(
        (existing) =>
          existing.id !== replacing?.id &&
          existing.id !== account.id &&
          existing.source === "discord" &&
          existing.mode !== "bot" &&
          (knownIds
            ? existing.remote_account_id !== null &&
              (existing.remote_account_id === userId ||
                (account.remote_account_id !== null &&
                  existing.remote_account_id === account.remote_account_id))
            : displayName.trim().toLowerCase() !== "discord" &&
              existing.display_name.trim().toLowerCase() ===
                displayName.trim().toLowerCase()),
      );
      if (duplicate) {
        const message = t("discord.alreadyConnected");
        removeAccountCache(account.id);
        void api.deleteAccount(account.id).then(refetch).catch(refetch);
        setError(message);
        refetch();
        return { ok: false, error: message };
      }
      if (account.status === "error") {
        const message =
          discordAccountFailure(account) ?? t("discord.sessionRejected");
        removeAccountCache(account.id);
        void api.deleteAccount(account.id).then(refetch).catch(refetch);
        setError(message);
        refetch();
        return { ok: false, error: message };
      }
      retireReplacedAccount(replacing, account.id);
      clearForm();
      setNotice(t("accounts.accountAdded", { account: displayName }));
      setAddApps(ADD_APPS_CLOSED);
      setDiscordOpen(false);
      refetch();
      return { ok: true };
    } catch (cause) {
      if (isTimeoutFailure(cause)) {
        const message = t("accounts.stillConnecting");
        setError(message);
        refetch();
        return { ok: false, error: message };
      }
      const message = discordSessionError(cause) ?? describeError(cause);
      setError(message);
      return { ok: false, error: message };
    } finally {
      setFormBusy(false);
    }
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

  /** Close the Snapchat browser; a brand-new pending account is removed. */
  function cancelSnapchatLogin() {
    const pending = snapchatAccount;
    const reconnecting = snapchatReconnect;
    const wasRelogin = Boolean(reloginAccount);
    const shouldDelete =
      Boolean(pending) &&
      shouldDeletePendingSnapchatAccount({
        reconnecting,
        verifyAttempted: snapchatVerifyAttempted,
        clearRejection: snapchatClearRejection,
      });
    setSnapchatOpen(false);
    setSnapchatAccount(null);
    setSnapchatReconnect(false);
    setSnapchatVerifyAttempted(false);
    setSnapchatClearRejection(false);
    if (pending && shouldDelete) {
      removeAccountCache(pending.id);
      void api.deleteAccount(pending.id).then(refetch).catch(refetch);
    }
    if (wasRelogin) {
      clearForm();
      setAddApps(ADD_APPS_CLOSED);
    }
    refetch();
  }

  async function beginLogin(account: BridgeAccount) {
    setLoginBusy(true);
    setLoginError(null);
    setCaptchaOpen(false);
    try {
      const result = await api.startAccountLogin(account.id);
      const next = applyLoginResult(EMPTY_LOGIN_FLOW, result);
      setLogin(next);
      if (next.phase === "connected") {
        finishLogin();
        return;
      }
      if (next.phase === "error") {
        // Instagram's bridge says whether the cookies expired or were signed
        // out; keep that sentence instead of a generic failure.
        const instagram =
          account.source === "instagram" ? instagramLoginMessage(result) : null;
        const discordCode =
          account.source === "discord"
            ? discordLoginCodeMessage(result.code)
            : null;
        setLoginError(
          instagram ??
            discordCode ??
            result.detail ??
            t("connections.login.failed"),
        );
      }
    } catch (cause) {
      if (isTimeoutFailure(cause)) {
        setLoginError(t("accounts.stillConnecting"));
        refetch();
      } else {
        setLoginError(describeError(cause));
      }
    } finally {
      setLoginBusy(false);
    }
  }

  async function startLogin() {
    if (!loginAccount || loginBusy) return;
    await beginLogin(loginAccount);
  }

  /**
   * Read the clipboard only when the user taps "Paste code". A focus listener
   * used to read it as soon as the code field was focused, which made Android
   * show its "ppipac pasted from your clipboard" toast on every sign-in.
   */
  async function pasteLoginCode() {
    if (loginBusy || loginCode.length > 0) return;
    try {
      const text = await Clipboard.getStringAsync();
      const code = otpPasteOffer(text, loginCode);
      if (!code) {
        setLoginError(t("accounts.noClipboardCode"));
        return;
      }
      setLoginError(null);
      setLoginCode(code);
    } catch {
      setLoginError(t("accounts.clipboardReadFailed"));
    }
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
      if (isTimeoutFailure(cause)) {
        setLoginError(t("accounts.stillConnecting"));
        refetch();
      } else {
        setLoginError(describeError(cause));
      }
    } finally {
      setLoginBusy(false);
    }
  }

  /**
   * The captcha was solved in the in-app browser. Only the token goes to the
   * server; the Discord password never passed through that page. The answer
   * continues the same state machine as a code (2FA next, connected, error).
   */
  async function submitCaptcha(token: string) {
    if (!loginAccount || loginBusy) return;
    setLoginBusy(true);
    setLoginError(null);
    try {
      const result = await api.verifyAccountLogin(loginAccount.id, {
        captcha: token,
      });
      const next = applyLoginResult(login, result);
      setLogin(next);
      if (next.phase === "connected") {
        setCaptchaOpen(false);
        finishLogin();
        return;
      }
      // Keep the sheet open until the server answers; a rejection or a lost
      // challenge closes it onto the panel with a visible sentence.
      const feedback = captchaSubmitFeedback(result, next.phase, {
        failed: t("connections.login.failed"),
        codeInvalid: t("connections.login.codeInvalid"),
      });
      setCaptchaOpen(false);
      if (feedback.error) setLoginError(feedback.error);
      if (feedback.clearCode) setLoginCode("");
    } catch (cause) {
      setCaptchaOpen(false);
      if (isTimeoutFailure(cause)) {
        setLoginError(t("accounts.stillConnecting"));
        refetch();
      } else {
        setLoginError(describeError(cause));
      }
    } finally {
      setLoginBusy(false);
    }
  }

  /**
   * Reconnect. A Discord user account is not restarted: its stored blob is a
   * session token, and once Discord rejects it a start would replay the same
   * dead token. Rows that need a fresh sign-in use {@link signInAgain}; every
   * other source keeps the plain start, which is meaningful for a stored
   * session (WhatsApp) or a code login.
   */
  function reconnect(account: BridgeAccount) {
    if (reconnectNeedsLogin(account)) {
      // Slack user sessions and Discord botless accounts must sign in again
      // rather than replaying a dead stored token. Slack opens its browser
      // sheet; Discord opens the QR sheet on the screen.
      if (account.source === "slack") {
        openSlackLogin(account);
        return;
      }
      if (account.source === "discord") {
        openDiscordLogin(account);
        return;
      }
      if (account.source === "snapchat") {
        void openSnapchatLogin(account);
        return;
      }
      setAddApps(ADD_APPS_CLOSED);
      setQrReconnect(true);
      setQrAccount(account);
      return;
    }
    void act(account, "start");
  }

  /** The row action for an account whose stored credentials cannot connect. */
  function signInAgain(account: BridgeAccount) {
    if (account.source === "instagram") {
      openInstagramLogin(account);
      return;
    }
    if (account.source === "slack" && account.mode !== "bot") {
      openSlackLogin(account);
      return;
    }
    if (account.source === "discord") {
      openDiscordLogin(account);
      return;
    }
    if (account.source === "snapchat") {
      void openSnapchatLogin(account);
      return;
    }
    if (reconnectNeedsLogin(account)) {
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
      title: t("accounts.deleteTitle", { account: account.display_name }),
      message: t("accounts.deleteMessage"),
      actions: [
        { label: t("common.cancel"), cancel: true },
        {
          label: t("common.delete"),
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
  const whatsappUi = whatsappUiState(whatsapp);
  const whatsappOn = isWhatsAppConnected(whatsapp);
  const whatsappLinked = isWhatsAppLinked(whatsapp);
  const whatsappDevice =
    realtime.pairingDeviceLabel ?? pairingDeviceLabel(whatsapp);
  const panel = loginPanelFor(login);
  /** The source's own honest sentence under a failed sign-in, if it has one. */
  const failureNote = loginAccount ? loginFailureNote(loginAccount.source) : null;

  /** One account row, shared by the page list and the manage body. */
  function renderAccount(account: BridgeAccount, index: number) {
    const working = busy?.startsWith(account.id) ?? false;
    const connected = account.status === "connected";
    const errorCopy = accountDisplayError(account);
    const action = accountRowAction(account);
    return (
      <Reveal
        key={account.id}
        delay={Math.min(index, 4) * 35}
        distance={6}
        style={styles.account}
      >
        <View style={styles.accountTop}>
          <SourceGlyph source={account.source} size={28} />
          <View
            style={[styles.dot, { backgroundColor: statusTone(account.status) }]}
          />
          <View style={styles.accountBody}>
            <AppText variant="body" style={styles.accountName}>
              {account.display_name}
            </AppText>
            <AppText variant="micro">
              {sourceLabel(account.source)}
              {isExperimentalSource(account.source)
                ? ` · ${t("settings.experimental.title")}`
                : ""}
              {connected ? "" : ` · ${accountStatusLabel(account.status)}`}
            </AppText>
          </View>
        </View>
        {errorCopy ? (
          <AppText variant="micro" color={colors.danger}>
            {errorCopy}
          </AppText>
        ) : null}
        <View style={styles.actions}>
          {action.kind === "logout" ? (
            <TextButton
              onPress={() => void act(account, "logout")}
              disabled={working}
              color={colors.moss}
            >
              {action.label}
            </TextButton>
          ) : action.kind === "sign_in_again" ? (
            <TextButton
              onPress={() => signInAgain(account)}
              disabled={working}
              color={colors.moss}
            >
              {action.label}
            </TextButton>
          ) : (
            <TextButton
              onPress={() => reconnect(account)}
              disabled={working || action.disabled}
            >
              {action.label}
            </TextButton>
          )}
          <TextButton
            onPress={() => confirmDelete(account)}
            disabled={working}
            color={colors.danger}
          >
            {working ? t("common.working") : t("common.delete")}
          </TextButton>
        </View>
      </Reveal>
    );
  }

  /**
   * Where the next 2FA code comes from, in the user's language. Discord only
   * reports MFA methods (TOTP/SMS/...), not a masked target, so the generic
   * authenticator hint is the fallback when no method is supplied.
   */
  const loginCodeHint =
    login.phase === "code"
      ? login.method === "sms"
        ? login.destination
          ? t("connections.login.mfaSmsTo", { destination: login.destination })
          : t("connections.login.mfaSms")
        : login.method === "email"
          ? login.destination
            ? t("connections.login.mfaEmailTo", { destination: login.destination })
            : t("connections.login.mfaEmail")
          : login.method === "backup"
            ? t("connections.login.mfaBackup")
            : login.method === "webauthn"
              ? t("connections.login.mfaSecurityKey")
              : loginAccount?.source === "discord"
                ? t("connections.login.mfaApp")
                : null
      : null;

  /**
   * The login body: the same panels the inline form used, unchanged. A login
   * that already has an account shows the code/password step; otherwise the
   * credential form (with Discord's QR link).
   */
  const loginBody =
    addApps.phase === "login" && selected && selectedInfo ? (
      loginAccount ? (
        <Reveal key={`login-${loginAccount.id}`} style={styles.form} distance={6}>
          {panel.heading ? (
            <AppText variant="section">
              {panel.heading === "password"
                ? t("connections.login.password")
                : panel.heading === "failed"
                  ? t("connections.login.failed")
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
          {loginCodeHint ? (
            <AppText variant="micro">{loginCodeHint}</AppText>
          ) : null}

          {panel.input ? (
            <View style={styles.loginForm}>
              <Reveal distance={4}>
                <Field
                  label={
                    login.phase === "password"
                      ? t("connections.login.passwordHint")
                      : t("accounts.code")
                  }
                  appearance="filled"
                  value={loginCode}
                  onChangeText={(value) => setLoginCode(value)}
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
              {login.phase !== "password" ? (
                <Reveal distance={4}>
                  <TextButton
                    onPress={() => void pasteLoginCode()}
                    disabled={loginBusy || loginCode.length > 0}
                    color={colors.moss}
                  >
                    {t("accounts.pasteCode")}
                  </TextButton>
                </Reveal>
              ) : null}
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
          ) : loginWaitsForCaptcha(login) && captchaAvailable ? (
            <Button
              variant="signal"
              onPress={() => {
                setLoginError(null);
                setCaptchaOpen(true);
              }}
              loading={loginBusy}
            >
              <AppText variant="button" color={colors.accentInk}>
                {t("accounts.solveCaptcha")}
              </AppText>
            </Button>
          ) : login.phase === "error" && captchaPendingGone(loginError) ? (
            <Button
              variant="signal"
              onPress={() => void beginLogin(loginAccount)}
              loading={loginBusy}
            >
              <AppText variant="button" color={colors.accentInk}>
                {t("accounts.signInAgain")}
              </AppText>
            </Button>
          ) : failureNote && failureNote !== loginError ? (
            <AppText variant="micro">{failureNote}</AppText>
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
            * One explanation, not two: each source's `limit` already carries
            * its honest line (Instagram's dead password sign-in included).
            */}
          <Reveal delay={fieldDelay(0)} distance={4}>
            <AppText variant="micro">{sourceMeta(selected).limit}</AppText>
          </Reveal>
          {selected === "instagram" && activeMode === "user" ? (
            <Reveal delay={fieldDelay(0)} distance={4}>
              <AppText variant="micro">
                {t("accounts.instagramOwnPage")}
              </AppText>
            </Reveal>
          ) : null}
          {selected === "discord" && activeMode === "user" ? (
            <Reveal delay={fieldDelay(0)} distance={4}>
              <AppText variant="micro">
                {discordManual ? t("discord.manualHint") : t("discord.hint")}
              </AppText>
            </Reveal>
          ) : selected === "discord" ? (
            <Reveal delay={fieldDelay(0)} distance={4}>
              <AppText variant="micro">{t("accounts.discordPasswordHint")}</AppText>
            </Reveal>
          ) : null}
          {selected === "discord" &&
          activeMode === "user" &&
          discordBrowserMode &&
          !discordBrowserAvailable ? (
            <Reveal delay={fieldDelay(0)} distance={4}>
              <Notice tone="warn">{t("discord.unavailable")}</Notice>
            </Reveal>
          ) : null}
          {selected === "slack" && activeMode === "user" ? (
            <Reveal delay={fieldDelay(0)} distance={4}>
              <AppText variant="micro">{t("slack.hint")}</AppText>
            </Reveal>
          ) : null}
          {selected === "slack" &&
          activeMode === "user" &&
          slackBrowserMode &&
          !slackBrowserAvailable ? (
            <Reveal delay={fieldDelay(0)} distance={4}>
              <Notice tone="warn">{t("slack.unavailable")}</Notice>
            </Reveal>
          ) : null}
          {selected === "slack" && activeMode === "user" && slackManual ? (
            <Reveal delay={fieldDelay(0)} distance={4}>
              <AppText variant="micro">{t("slack.manualHint")}</AppText>
            </Reveal>
          ) : null}
          {selected === "snapchat" && activeMode === "user" ? (
            <Reveal delay={fieldDelay(0)} distance={4}>
              <AppText variant="micro">{t("snapchat.hint")}</AppText>
            </Reveal>
          ) : null}
          {selected === "snapchat" &&
          activeMode === "user" &&
          snapchatBrowserMode &&
          !snapchatBrowserAvailable ? (
            <Reveal delay={fieldDelay(0)} distance={4}>
              <Notice tone="warn">{t("snapchat.unavailable")}</Notice>
            </Reveal>
          ) : null}

          {requiredFields.length > 0 ? (
            <View style={styles.fieldGroup}>
              <AppText variant="label">{t("accounts.required")}</AppText>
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
              <AppText variant="label">{t("accounts.optional")}</AppText>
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

          {selected === "discord" && activeMode === "user" ? (
            <TextButton
              onPress={() => {
                setDiscordManual((current) => !current);
                setError(null);
              }}
              disabled={formBusy}
              color={colors.moss}
            >
              {discordManual
                ? t("accounts.signInWithDiscord")
                : t("discord.manualFallback")}
            </TextButton>
          ) : null}
          {selected === "slack" && activeMode === "user" ? (
            <TextButton
              onPress={() => {
                setSlackManual((current) => !current);
                setError(null);
              }}
              disabled={formBusy}
              color={colors.moss}
            >
              {slackManual
                ? t("accounts.signInWithSlack")
                : t("slack.manualFallback")}
            </TextButton>
          ) : null}
          {supportsQrLogin(selected) && !discordBrowserMode ? (
            <TextButton
              onPress={() => void connectWithQr()}
              disabled={formBusy}
              color={colors.moss}
            >
              {selected === "discord"
                ? t("accounts.tryQrDiscord")
                : t("accounts.connectWithQr")}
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
          <AppText variant="meta">{t("accounts.nothingConnected")}</AppText>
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
            {t("accounts.addAnother")}
          </AppText>
        </Button>
      </View>
    ) : null;

  const windowFooter =
    addApps.phase === "login" &&
    selected &&
    selectedInfo &&
    !loginAccount ? (
      selected === "instagram" && activeMode === "user" ? (
        <Button
          variant="signal"
          onPress={() => openInstagramLogin()}
          loading={formBusy}
          disabled={!supported}
        >
          <AppText variant="button" color={colors.accentInk}>
            {t("accounts.signInWithInstagram")}
          </AppText>
        </Button>
      ) : selected === "discord" && activeMode === "user" && !discordManual ? (
        <Button
          variant="signal"
          onPress={() => openDiscordLogin()}
          loading={formBusy}
          disabled={!supported}
        >
          <AppText variant="button" color={colors.accentInk}>
            {t("accounts.signInWithDiscord")}
          </AppText>
        </Button>
      ) : selected === "slack" && activeMode === "user" && !slackManual ? (
        <Button
          variant="signal"
          onPress={() => openSlackLogin()}
          loading={formBusy}
          disabled={!supported}
        >
          <AppText variant="button" color={colors.accentInk}>
            {t("accounts.signInWithSlack")}
          </AppText>
        </Button>
      ) : selected === "snapchat" && activeMode === "user" ? (
        <Button
          variant="signal"
          onPress={() => void openSnapchatLogin()}
          loading={formBusy}
          disabled={!supported}
        >
          <AppText variant="button" color={colors.accentInk}>
            {t("accounts.signInWithSnapchat")}
          </AppText>
        </Button>
      ) : (
        <Button
          variant="signal"
          onPress={() => void connect()}
          loading={formBusy}
          disabled={!supported}
        >
          <AppText variant="button" color={colors.accentInk}>
            {reloginAccount
              ? t("accounts.signInAgain")
              : t("connections.login.continue")}
          </AppText>
        </Button>
      )
    ) : null;

  return (
    <TabSwipe current="account">
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label={t("common.back")}
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="section">{t("accounts.title")}</AppText>
      </View>
      <Rule />

      <OfflineBanner style={styles.offlineBanner} />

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
          <Notice tone="warn">{t("accounts.whatsappOnly")}</Notice>
        ) : null}
        {!sourcesSupported ? (
          <Notice tone="warn">{t("accounts.usingDefaultFields")}</Notice>
        ) : null}
        {accountsError ? (
          <Notice tone="danger">{describeError(accountsError)}</Notice>
        ) : null}
        {sourcesError ? (
          <Notice tone="danger">{describeError(sourcesError)}</Notice>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {notice ? <Notice tone="plain">{notice}</Notice> : null}

        <Section title={t("accounts.whatsapp")}>
          <AppText variant="body">
            {whatsappOn
              ? whatsappDevice
                ? t("connect.linkedDevice", { device: whatsappDevice })
                : whatsapp?.phone_number
                  ? (pairingPhoneLabel(whatsapp.phone_number) ??
                    whatsapp.phone_number)
                  : t("accounts.linked")
              : whatsappUi === "reconnecting"
                ? t("status.stateReconnecting")
                : whatsappUi === "pairing"
                  ? t("accounts.waitingForScan")
                  : t("accounts.notLinked")}
          </AppText>
          <Button variant="signal" onPress={() => router.push("/(app)/connect")}>
            <AppText variant="button" color={colors.accentInk}>
              {whatsappLinked
                ? t("accounts.manageWhatsApp")
                : t("accounts.pairWhatsApp")}
            </AppText>
          </Button>
        </Section>

        <Rule />

        <Section title={t("accounts.apps")}>
          {accounts.length === 0 ? (
            <AppText variant="meta">{t("accounts.nothingConnected")}</AppText>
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
              accessibilityLabel={t("accounts.addApp")}
              containerStyle={styles.addAppWrap}
            >
              <View style={styles.addApp}>
                <View style={styles.addAppWell}>
                  <AppText style={styles.addAppPlus}>+</AppText>
                </View>
                <View style={styles.addAppCopy}>
                  <AppText variant="body" style={styles.addAppTitle}>
                    {t("accounts.addApp")}
                  </AppText>
                  <AppText variant="micro" numberOfLines={1}>
                    Telegram, Discord, Slack, Matrix, Instagram, Facebook, Snapchat
                  </AppText>
                </View>
                <Icon name="chevronRight" size={16} color={colors.moss} />
              </View>
            </PressableScale>
          </View>
        </Section>

        <View style={styles.footer}>
          <TextButton onPress={() => router.push("/(app)/settings")} color={colors.moss}>
            {t("nav.settings")}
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
        whatsappConnected={whatsappLinked}
        smsConnected={smsConnected}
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
        onPassword={usePasswordInsteadOfQr}
      />

      <CaptchaSheet
        challenge={captchaOpen ? (login.captcha ?? null) : null}
        busy={loginBusy}
        onToken={(token) => void submitCaptcha(token)}
        onCancel={() => {
          if (!loginBusy) setCaptchaOpen(false);
        }}
      />

      <InstagramLoginSheet
        visible={instagramOpen}
        onCancel={() => {
          setInstagramOpen(false);
          if (reloginAccount && !loginAccount) {
            clearForm();
            setAddApps(ADD_APPS_CLOSED);
          }
        }}
        onDone={(session) => {
          setInstagramOpen(false);
          void connectWithInstagramSession(session);
        }}
      />

      <DiscordLoginSheet
        visible={discordOpen}
        onCancel={() => {
          setDiscordOpen(false);
          if (reloginAccount && !loginAccount) {
            clearForm();
            setAddApps(ADD_APPS_CLOSED);
          }
        }}
        onFallback={() => {
          setDiscordOpen(false);
          setDiscordManual(true);
          setError(null);
        }}
        onDone={(session) => connectWithDiscordSession(session)}
      />

      <SlackLoginSheet
        visible={slackOpen}
        initialWorkspace={
          reloginAccount?.source === "slack" &&
          /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(
            reloginAccount.display_name.trim(),
          ) &&
          reloginAccount.display_name.trim().toLowerCase() !== "slack"
            ? reloginAccount.display_name.trim()
            : ""
        }
        onCancel={() => {
          setSlackOpen(false);
          if (reloginAccount && !loginAccount) {
            clearForm();
            setAddApps(ADD_APPS_CLOSED);
          }
        }}
        onFallback={() => {
          setSlackOpen(false);
          setSlackManual(true);
          setError(null);
        }}
        onDone={(session) => connectWithSlackSession(session)}
      />

      <SnapchatLoginSheet
        visible={snapchatOpen}
        loginUrl={snapchatConfig.loginUrl}
        userAgent={snapchatConfig.userAgent}
        cookieDomains={snapchatConfig.cookieDomains}
        onCancel={cancelSnapchatLogin}
        onDone={(session) => connectWithSnapchatSession(session)}
      />
    </Screen>
    </TabSwipe>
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
  offlineBanner: { paddingHorizontal: 20, paddingTop: 8 },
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
