import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type Ref,
} from "react";
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Modal,
  Platform,
  StyleSheet,
  View,
} from "react-native";
import type { Cookies } from "@react-native-cookies/cookies";
import { requireOptionalNativeModule } from "expo";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { WebViewMessageEvent, WebViewProps } from "react-native-webview";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import {
  DISCORD_CAPTURE_POLL_MS,
  DISCORD_CAPTURE_TIMEOUT_MS,
  DISCORD_LOGIN_RECOVERY_INITIAL,
  DISCORD_LOGIN_URL,
  buildDiscordWebSession,
  classifyDiscordNavigation,
  clearDiscordBrowserData,
  discordCleanupSettled,
  discordFreshSessionScript,
  discordIssueLine,
  discordOriginWhitelist,
  discordPageProbeScript,
  discordPageUrl,
  discordRecoveryLoadStarted,
  discordRecoveryProcessGone,
  discordRecoveryReloadStarted,
  discordRecoveryReset,
  discordSignInReady,
  parseDiscordSessionProbe,
  type DiscordLoginRecovery,
  type DiscordSessionProbe,
  type DiscordSignInReadiness,
  type DiscordWebSession,
} from "@/lib/discord-session";
import { useI18n } from "@/lib/i18n";
import {
  loginChromeVisible,
  loginFloatingControlsVisible,
  loginFloatingIssueVisible,
} from "@/lib/login-chrome";
import { colors, radius } from "@/lib/theme";

type WebViewHandle = {
  injectJavaScript: (script: string) => void;
  clearCache?: (includeDiskFiles: boolean) => void;
  clearHistory?: () => void;
  clearFormData?: () => void;
};

type WebViewComponent = ComponentType<
  WebViewProps & { ref?: Ref<WebViewHandle> }
>;

type CookieManagerModule = {
  get: (url: string, useWebKit?: boolean) => Promise<Cookies>;
  clearAll: (useWebKit?: boolean) => Promise<boolean>;
  flush?: () => Promise<void>;
};

/**
 * The WebView is a native module and the JS ships over OTA independently of
 * the APK, so an older build may have no `RNCWebViewModule`. Asking for the
 * module first keeps the require from throwing; the sheet then offers the
 * manual password/token fallback instead of crashing the accounts page.
 */
function loadWebView(): WebViewComponent | null {
  if (Platform.OS === "web") return null;
  try {
    if (!requireOptionalNativeModule("RNCWebViewModule")) return null;
    return require("react-native-webview").WebView as WebViewComponent;
  } catch {
    return null;
  }
}

/** Optional: only used to clear the sign-in cookies on close. */
function loadCookieManager(): CookieManagerModule | null {
  if (Platform.OS === "web") return null;
  try {
    const native =
      Platform.OS === "ios"
        ? requireOptionalNativeModule("RNCookieManagerIOS")
        : requireOptionalNativeModule("RNCookieManagerAndroid");
    if (!native) return null;
    return require("@react-native-cookies/cookies") as CookieManagerModule;
  } catch {
    return null;
  }
}

const WebView = loadWebView();
const CookieManager = loadCookieManager();

const ORIGIN_WHITELIST = discordOriginWhitelist();

/** False on web and on older APKs without the WebView native module. */
export const discordBrowserAvailable = WebView !== null;

/** Result the accounts screen returns so a rejected session stays in the sheet. */
export interface DiscordConnectOutcome {
  ok: boolean;
  error?: string | null;
}

/** The latest cleanup; the login page waits for it (see discordCleanupSettled). */
let cleanup: Promise<void> = Promise.resolve();

function clearBrowserData(web: WebViewHandle | null = null) {
  cleanup = clearDiscordBrowserData({
    cookieManager: CookieManager,
    injectScript: (script) => {
      try {
        web?.injectJavaScript(script);
      } catch {
        // The page may already be tearing down.
      }
    },
    clearCache: (includeDiskFiles) => {
      try {
        web?.clearCache?.(includeDiskFiles);
      } catch {
        // An older WebView build may not expose this command.
      }
    },
    clearHistory: () => {
      try {
        web?.clearHistory?.();
      } catch {
        // iOS has no clearHistory command.
      }
    },
    clearFormData: () => {
      try {
        web?.clearFormData?.();
      } catch {
        // Best effort.
      }
    },
  });
}

/** Log only the stage and a scrubbed error line; never page content or tokens. */
function noteIssue(stage: string, cause: unknown) {
  try {
    console.warn(discordIssueLine(stage, cause));
  } catch {
    // Logging must never become a new crash path.
  }
}

function makeNonce(): string {
  return `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

type DiscordLoginPhase = "signingIn" | "detected";

const EMPTY_READINESS: DiscordSignInReadiness = {
  hasToken: false,
  signedInPage: false,
  ready: false,
};

/**
 * Discord's own sign-in page in the app's browser.
 *
 * The person signs in on discord.com (including hCaptcha and any email/2FA
 * verification) on their own connection and user agent. After login the
 * injected page probe reads the resulting session token from the web client's
 * storage, and ppipac stores it as the account's user token. Manual password
 * (with the legacy captcha sheet) and token paste remain available as a
 * fallback for older builds or when Discord changes its page.
 */
export function DiscordLoginSheet({
  visible,
  onCancel,
  onDone,
  onFallback,
}: {
  visible: boolean;
  onCancel: () => void;
  onDone: (
    session: DiscordWebSession,
  ) => Promise<DiscordConnectOutcome | void> | DiscordConnectOutcome | void;
  onFallback: () => void;
}) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [phase, setPhase] = useState<DiscordLoginPhase>("signingIn");
  const [chromeHidden, setChromeHidden] = useState(false);
  const [startUrl, setStartUrl] = useState(DISCORD_LOGIN_URL);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reading, setReading] = useState(false);
  const [browserReady, setBrowserReady] = useState(false);
  /** Only the newest open/reload may mount the browser. */
  const prepareRef = useRef(0);
  const [timedOut, setTimedOut] = useState(false);
  const [captured, setCaptured] = useState<DiscordWebSession | null>(null);
  const [readiness, setReadiness] =
    useState<DiscordSignInReadiness>(EMPTY_READINESS);
  const [probeNonce, setProbeNonce] = useState(makeNonce);
  const [storageNonce, setStorageNonce] = useState(makeNonce);
  const [recovery, setRecovery] = useState<DiscordLoginRecovery>(
    DISCORD_LOGIN_RECOVERY_INITIAL,
  );
  const recoveryRef = useRef(recovery);
  recoveryRef.current = recovery;
  const probeRef = useRef<DiscordSessionProbe | null>(null);
  const currentUrlRef = useRef(DISCORD_LOGIN_URL);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const phaseRef = useRef<DiscordLoginPhase>(phase);
  phaseRef.current = phase;
  const mountedRef = useRef(true);
  const webRef = useRef<WebViewHandle | null>(null);

  function updateRecovery(
    transform: (state: DiscordLoginRecovery) => DiscordLoginRecovery,
  ) {
    const next = transform(recoveryRef.current);
    if (next === recoveryRef.current) return;
    recoveryRef.current = next;
    setRecovery(next);
  }

  function injectScript(stage: string, script: string) {
    try {
      webRef.current?.injectJavaScript(script);
    } catch (cause) {
      noteIssue(stage, cause);
    }
  }

  /** Mount the login page once the previous session is really gone. */
  function prepareBrowser() {
    const run = (prepareRef.current += 1);
    setBrowserReady(false);
    void discordCleanupSettled(cleanup).then(() => {
      if (mountedRef.current && run === prepareRef.current) {
        setBrowserReady(true);
      }
    });
  }

  function resetCaptureState() {
    probeRef.current = null;
    setCaptured(null);
    setReadiness(EMPTY_READINESS);
    setError(null);
    setTimedOut(false);
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Each opening starts at Discord's login page with fresh probe/storage
  // nonces; closing clears everything the WebView kept. The captured session
  // lives only in memory and one request.
  useEffect(() => {
    if (!visible) {
      resetCaptureState();
      setProbeNonce(makeNonce());
      setStorageNonce(makeNonce());
      updateRecovery(discordRecoveryReset);
      setChromeHidden(false);
      return;
    }
    setChromeHidden(false);
    setPhase("signingIn");
    setStartUrl(DISCORD_LOGIN_URL);
    currentUrlRef.current = DISCORD_LOGIN_URL;
    setLoading(true);
    setReading(false);
    resetCaptureState();
    updateRecovery(discordRecoveryReset);
    prepareBrowser();
    return () => {
      prepareRef.current += 1;
      setBrowserReady(false);
      clearBrowserData(webRef.current);
    };
    // Only a visible/open transition resets the sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        clearBrowserData(webRef.current);
        onCancel();
        return true;
      },
    );
    return () => subscription.remove();
  }, [onCancel, visible]);

  function applyAuthState(
    nextProbe: DiscordSessionProbe | null,
    url: string,
  ) {
    const nextReadiness = discordSignInReady(nextProbe, url);
    setReadiness(nextReadiness);
    if (nextReadiness.ready && nextProbe) {
      const session = buildDiscordWebSession(nextProbe, url);
      if (session) {
        setCaptured(session);
        setTimedOut(false);
        setPhase("detected");
      }
    }
  }

  function checkSession() {
    if (!visibleRef.current || !mountedRef.current) return;
    applyAuthState(probeRef.current, currentUrlRef.current);
  }

  // Poll the injected probe while signing in. It runs on Discord pages; the
  // page itself posts the token once per token/page URL.
  useEffect(() => {
    if (!visible || phase !== "signingIn" || recovery.stopped) return;
    const pollScript = discordPageProbeScript(probeNonce);
    const tick = () => {
      if (
        !visibleRef.current ||
        phaseRef.current !== "signingIn" ||
        recoveryRef.current.stopped
      ) {
        return;
      }
      if (discordPageUrl(currentUrlRef.current)) {
        injectScript("poll-probe", pollScript);
      }
      checkSession();
    };
    const interval = setInterval(tick, DISCORD_CAPTURE_POLL_MS);
    tick();
    const timeout = setTimeout(() => {
      if (visibleRef.current && phaseRef.current === "signingIn") {
        setTimedOut(true);
      }
    }, DISCORD_CAPTURE_TIMEOUT_MS);
    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
    // `checkSession`/`injectScript` read refs and current state; restarting on
    // generation changes is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, phase, startUrl, recovery.generation, recovery.stopped, probeNonce]);

  function handleMessage(event: WebViewMessageEvent) {
    try {
      const data = event?.nativeEvent?.data;
      if (typeof data !== "string") return;
      // The nonce proves the message came from our main-frame probe script;
      // subframes (hCaptcha/Google) can call the bridge too but lack the nonce.
      const parsed = parseDiscordSessionProbe(data, probeNonce);
      if (!parsed) return;
      probeRef.current = parsed;
      if (parsed.url) currentUrlRef.current = parsed.url;
      applyAuthState(parsed, currentUrlRef.current);
    } catch (cause) {
      noteIssue("message", cause);
    }
  }

  function handleBrowserStopped(webGeneration: number, cause?: unknown) {
    const next = discordRecoveryProcessGone(recoveryRef.current, {
      visible: visibleRef.current && mountedRef.current,
      generation: webGeneration,
    });
    if (next === recoveryRef.current) return;
    if (cause !== undefined) noteIssue("render-process", cause);
    recoveryRef.current = next;
    setRecovery(next);
    setLoading(false);
  }

  function reloadBrowser() {
    // "Sign in again" must drop the previous Discord session, not just reload
    // the page into the same account.
    clearBrowserData(webRef.current);
    setProbeNonce(makeNonce());
    setStorageNonce(makeNonce());
    resetCaptureState();
    currentUrlRef.current = DISCORD_LOGIN_URL;
    setStartUrl(DISCORD_LOGIN_URL);
    setLoading(true);
    setReading(false);
    setPhase("signingIn");
    updateRecovery(discordRecoveryReloadStarted);
    prepareBrowser();
  }

  function cancel() {
    clearBrowserData(webRef.current);
    onCancel();
  }

  function useManualFallback() {
    clearBrowserData(webRef.current);
    onFallback();
  }

  function missingSessionError(current: DiscordSignInReadiness): string {
    if (!current.signedInPage) return t("discord.finishSignInHint");
    if (!current.hasToken) return t("discord.missingToken");
    return t("discord.notSignedIn");
  }

  async function finish() {
    if (reading) return;
    setReading(true);
    setError(null);
    try {
      const currentProbe = probeRef.current;
      const ready = discordSignInReady(currentProbe, currentUrlRef.current);
      setReadiness(ready);
      if (!ready.ready) {
        setError(missingSessionError(ready));
        return;
      }
      const session = buildDiscordWebSession(
        currentProbe,
        currentUrlRef.current,
      );
      if (!session) {
        setError(t("discord.missingToken"));
        return;
      }
      // Drop the token from the WebView before the server call closes this
      // sheet: the WebView unmounts before passive cleanup can inject script.
      clearBrowserData(webRef.current);
      probeRef.current = null;
      setCaptured(null);
      setReadiness(EMPTY_READINESS);
      const outcome = await onDone(session);
      if (outcome && outcome.ok === false && mountedRef.current) {
        setError(
          outcome.error?.trim() ? outcome.error : t("discord.sessionRejected"),
        );
      }
    } catch (cause) {
      noteIssue("finish", cause);
      if (mountedRef.current) setError(t("discord.sessionRejected"));
    } finally {
      if (mountedRef.current) setReading(false);
    }
  }

  if (!visible) return null;

  const Browser = discordBrowserAvailable ? WebView : null;
  const probeScript = discordPageProbeScript(probeNonce);
  const freshSessionScript = discordFreshSessionScript(storageNonce);
  const generation = recovery.generation;
  const hideChrome = !loginChromeVisible(chromeHidden);
  const showFloatingControls = loginFloatingControlsVisible(
    chromeHidden,
    phase,
  );
  const collapsedError = recovery.stopped
    ? t("discord.browserStoppedHint")
    : error;
  const collapsedNotice =
    collapsedError ??
    (timedOut && phase === "signingIn" ? t("discord.timeout") : null);
  const showFloatingNotice = loginFloatingIssueVisible(
    chromeHidden,
    phase,
    Boolean(collapsedNotice),
  );
  const floatingNoticeTone =
    recovery.stopped || (!collapsedError && timedOut) ? "warn" : "danger";
  // Keep the floating pills inside the top safe area, clear of the status bar.
  const floatingTop = insets.top + 8;
  const floatingNoticeTop = floatingTop + 48 + 8;

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={cancel}
    >
      <View style={styles.safe}>
        <View
          style={[
            styles.fullscreen,
            {
              paddingTop: insets.top,
              paddingBottom: chromeHidden ? 0 : insets.bottom,
            },
          ]}
          pointerEvents={phase === "detected" ? "none" : "auto"}
          accessibilityElementsHidden={phase === "detected"}
          importantForAccessibility={
            phase === "detected" ? "no-hide-descendants" : "auto"
          }
        >
          {hideChrome ? null : (
            <>
              <View style={styles.header}>
                <IconButton
                  icon="back"
                  label={t("common.back")}
                  onPress={cancel}
                />
                <AppText variant="section" style={styles.headerTitle}>
                  {t("discord.signInTitle")}
                </AppText>
                <IconButton
                  icon="close"
                  label={t("discord.hideHeader")}
                  onPress={() => setChromeHidden(true)}
                />
              </View>
              <View style={styles.notes}>
                <AppText variant="micro" style={styles.hint}>
                  {t("discord.hint")}
                </AppText>
                <AppText variant="micro" style={styles.hint}>
                  {t("discord.passkeyHint")}
                </AppText>
                {!Browser ? (
                  <Notice tone="warn">{t("discord.unavailable")}</Notice>
                ) : recovery.stopped ? (
                  <Notice
                    tone="warn"
                    action={
                      <TextButton onPress={reloadBrowser}>
                        {t("discord.reload")}
                      </TextButton>
                    }
                  >
                    {t("discord.browserStoppedHint")}
                  </Notice>
                ) : null}
                {timedOut && phase === "signingIn" ? (
                  <Notice
                    tone="warn"
                    action={
                      <TextButton onPress={reloadBrowser}>
                        {t("discord.reload")}
                      </TextButton>
                    }
                  >
                    {t("discord.timeout")}
                  </Notice>
                ) : null}
                {error ? <Notice tone="danger">{error}</Notice> : null}
                {reading ? (
                  <Notice tone="offline">{t("discord.finishing")}</Notice>
                ) : null}
                {phase === "signingIn" && !captured ? (
                  <AppText variant="micro" style={styles.hint}>
                    {loading ? t("discord.loading") : t("discord.detecting")}
                  </AppText>
                ) : null}
                <TextButton
                  onPress={useManualFallback}
                  disabled={reading}
                  color={colors.moss}
                >
                  {t("discord.manualFallback")}
                </TextButton>
              </View>
            </>
          )}
          {!Browser ? null : recovery.stopped ? (
            <View style={styles.stopped}>
              <AppText variant="meta">
                {t("discord.browserStoppedHint")}
              </AppText>
            </View>
          ) : (
            <View key="discord-browser-wrap" style={styles.webWrap}>
              {browserReady ? (
                <Browser
                  key={`discord-browser-${generation}`}
                  ref={webRef}
                  style={styles.web}
                  source={{ uri: startUrl }}
                  // No custom user agent: claiming another browser contradicts
                  // everything else Discord sees and can fail its verification.
                  injectedJavaScript={probeScript}
                  injectedJavaScriptForMainFrameOnly
                  injectedJavaScriptBeforeContentLoaded={freshSessionScript}
                  injectedJavaScriptBeforeContentLoadedForMainFrameOnly
                  originWhitelist={ORIGIN_WHITELIST}
                  onShouldStartLoadWithRequest={(request) => {
                    try {
                      const decision = classifyDiscordNavigation(
                        request?.url ?? "",
                        { isTopFrame: request?.isTopFrame !== false },
                      );
                      if (decision.kind === "allow") return true;
                      if (decision.kind === "external") {
                        void Linking.openURL(decision.url).catch((cause) => {
                          noteIssue("external-link", cause);
                        });
                      }
                      return false;
                    } catch (cause) {
                      noteIssue("navigation", cause);
                      return false;
                    }
                  }}
                  onLoadStart={() => {
                    try {
                      if (generation !== recoveryRef.current.generation) return;
                      updateRecovery(discordRecoveryLoadStarted);
                      if (phaseRef.current === "detected") return;
                      setLoading(true);
                      probeRef.current = null;
                      setCaptured(null);
                      setReadiness(EMPTY_READINESS);
                    } catch (cause) {
                      noteIssue("load-start", cause);
                    }
                  }}
                  onLoadEnd={(event) => {
                    try {
                      if (generation !== recoveryRef.current.generation) return;
                      setLoading(false);
                      currentUrlRef.current =
                        event?.nativeEvent?.url || currentUrlRef.current;
                      if (discordPageUrl(currentUrlRef.current)) {
                        injectScript("page-probe", probeScript);
                      }
                      checkSession();
                    } catch (cause) {
                      noteIssue("load-end", cause);
                    }
                  }}
                  onNavigationStateChange={(state) => {
                    try {
                      if (generation !== recoveryRef.current.generation) return;
                      if (typeof state?.url === "string" && state.url) {
                        currentUrlRef.current = state.url;
                      }
                      if (discordPageUrl(currentUrlRef.current)) {
                        injectScript("nav-probe", probeScript);
                      }
                      checkSession();
                    } catch (cause) {
                      noteIssue("navigation-state", cause);
                    }
                  }}
                  onMessage={(event) => {
                    if (generation !== recoveryRef.current.generation) return;
                    handleMessage(event);
                  }}
                  onRenderProcessGone={(event) => {
                    handleBrowserStopped(generation, {
                      name: "WebView",
                      message: event?.nativeEvent?.didCrash
                        ? "renderer crashed"
                        : "renderer killed",
                    });
                  }}
                  onContentProcessDidTerminate={() => {
                    handleBrowserStopped(generation, {
                      name: "WebView",
                      message: "content process terminated",
                    });
                  }}
                  onError={() => {
                    try {
                      if (generation !== recoveryRef.current.generation) return;
                      setLoading(false);
                      setError(t("discord.pageLoadFailed"));
                    } catch (cause) {
                      noteIssue("load-error", cause);
                    }
                  }}
                  onHttpError={() => {
                    try {
                      if (generation !== recoveryRef.current.generation) return;
                      setLoading(false);
                    } catch (cause) {
                      noteIssue("http-error", cause);
                    }
                  }}
                  javaScriptEnabled
                  domStorageEnabled
                  // hCaptcha runs in a third-party frame and needs its cookies;
                  // cache stays enabled so its assets load reliably.
                  cacheEnabled
                  thirdPartyCookiesEnabled
                  // No cookies are shared with the app's other WebViews; the
                  // Discord sign-in browser is cleared on close. Deliberately
                  // not incognito: that wipes the global cookie jar on Android
                  // and makes hCaptcha/verification flaky.
                  sharedCookiesEnabled={false}
                  saveFormDataDisabled
                  setSupportMultipleWindows={false}
                  javaScriptCanOpenWindowsAutomatically={false}
                  allowFileAccess={false}
                  mixedContentMode="never"
                />
              ) : null}
              {loading ? (
                <View style={styles.spinner} pointerEvents="none">
                  <ActivityIndicator color={colors.moss} />
                </View>
              ) : null}
            </View>
          )}
        </View>

        {showFloatingControls ? (
          <>
            <View style={[styles.floatingBack, { top: floatingTop }]}>
              <View style={styles.floatingSurface}>
                <IconButton
                  icon="back"
                  label={t("common.back")}
                  onPress={cancel}
                />
              </View>
            </View>
            <View style={[styles.floatingActions, { top: floatingTop }]}>
              <View style={styles.floatingSurface}>
                <IconButton
                  icon="copy"
                  label={t("discord.manualFallback")}
                  onPress={useManualFallback}
                  disabled={reading}
                />
              </View>
              <View style={styles.floatingSurface}>
                <IconButton
                  icon="chevronDown"
                  label={t("common.show")}
                  onPress={() => setChromeHidden(false)}
                />
              </View>
            </View>
          </>
        ) : null}

        {showFloatingNotice && collapsedNotice ? (
          <View style={[styles.floatingNotice, { top: floatingNoticeTop }]}>
            <View style={styles.floatingNoticeSurface}>
              <Notice
                tone={floatingNoticeTone}
                action={
                  <TextButton onPress={reloadBrowser}>
                    {t("discord.reload")}
                  </TextButton>
                }
              >
                {collapsedNotice}
              </Notice>
            </View>
          </View>
        ) : null}

        {phase === "detected" ? (
          <View
            style={[
              styles.confirmRoot,
              { paddingBottom: Math.max(insets.bottom, 20) },
            ]}
          >
            <View style={styles.confirmCard}>
              <View style={styles.confirmBadge}>
                <Icon name="check" size={22} color={colors.accentInk} />
              </View>
              <View style={styles.confirmCopy}>
                <AppText variant="title">
                  {t("discord.detectedTitle")}
                </AppText>
                <AppText variant="meta" color={colors.moss}>
                  {t("discord.detectedFallback")}
                </AppText>
              </View>
              {error ? <Notice tone="danger">{error}</Notice> : null}
              {collapsedError && collapsedError !== error ? (
                <Notice tone="warn">{collapsedError}</Notice>
              ) : null}
              {reading ? (
                <Notice tone="offline">{t("discord.finishing")}</Notice>
              ) : null}
              <Button
                variant="signal"
                onPress={() => void finish()}
                loading={reading}
                disabled={!Browser || !readiness.ready || reading}
              >
                <AppText variant="button" color={colors.accentInk}>
                  {t("common.done")}
                </AppText>
              </Button>
              <TextButton
                onPress={reloadBrowser}
                disabled={reading}
                color={colors.moss}
              >
                {t("discord.signInAgain")}
              </TextButton>
              <TextButton
                onPress={useManualFallback}
                disabled={reading}
                color={colors.moss}
              >
                {t("discord.manualFallback")}
              </TextButton>
              <TextButton onPress={cancel} color={colors.moss}>
                {t("common.cancel")}
              </TextButton>
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.paper,
  },
  fullscreen: {
    flex: 1,
    backgroundColor: colors.paper,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 4,
  },
  headerTitle: { flex: 1 },
  notes: {
    paddingHorizontal: 20,
    gap: 8,
    marginBottom: 8,
  },
  hint: { marginBottom: 0 },
  webWrap: {
    flex: 1,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
    backgroundColor: colors.paper,
  },
  stopped: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  web: { flex: 1, backgroundColor: colors.paper },
  floatingBack: {
    position: "absolute",
    left: 12,
    zIndex: 10,
    elevation: 10,
  },
  floatingActions: {
    position: "absolute",
    right: 12,
    flexDirection: "row",
    gap: 8,
    zIndex: 10,
    elevation: 10,
  },
  floatingSurface: {
    backgroundColor: colors.paperRaised,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
    shadowColor: colors.ink,
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  floatingNotice: {
    position: "absolute",
    left: 12,
    right: 12,
    zIndex: 9,
    elevation: 9,
  },
  floatingNoticeSurface: {
    backgroundColor: colors.paperRaised,
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
    paddingHorizontal: 12,
    paddingVertical: 8,
    shadowColor: colors.ink,
    shadowOpacity: 0.14,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 5,
  },
  spinner: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmRoot: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: "flex-end",
  },
  confirmCard: {
    backgroundColor: colors.paperRaised,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
    paddingHorizontal: 20,
    paddingTop: 22,
    gap: 14,
    shadowColor: colors.ink,
    shadowOpacity: 0.16,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: -6 },
    elevation: 12,
  },
  confirmBadge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.signal,
  },
  confirmCopy: { gap: 4 },
});
