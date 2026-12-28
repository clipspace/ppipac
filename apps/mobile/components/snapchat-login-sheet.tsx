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
  SNAPCHAT_CAPTURE_POLL_MS,
  SNAPCHAT_CAPTURE_TIMEOUT_MS,
  SNAPCHAT_DEFAULT_LOGIN_CONFIG,
  SNAPCHAT_LOGIN_RECOVERY_INITIAL,
  SNAPCHAT_LOGIN_URL,
  buildSnapchatWebSession,
  classifySnapchatNavigation,
  clearSnapchatBrowserData,
  harvestSnapchatCookies,
  parseSnapchatProbe,
  snapchatCookieOrigins,
  snapchatIssueLine,
  snapchatOriginWhitelist,
  snapchatPageProbeScript,
  snapchatPageUrl,
  snapchatRecoveryLoadStarted,
  snapchatRecoveryProcessGone,
  snapchatRecoveryReloadStarted,
  snapchatRecoveryReset,
  snapchatSignInReady,
  type SnapchatConnectOutcome,
  type SnapchatCookie,
  type SnapchatCookieJar,
  type SnapchatLoginRecovery,
  type SnapchatSessionProbe,
  type SnapchatSignInReadiness,
  type SnapchatWebSession,
} from "@/lib/snapchat-session";
import { useI18n } from "@/lib/i18n";
import {
  loginChromeVisible,
  loginFloatingControlsVisible,
  loginFloatingIssueVisible,
} from "@/lib/login-chrome";
import { colors, radius } from "@/lib/theme";

export type { SnapchatConnectOutcome } from "@/lib/snapchat-session";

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
 * module first keeps the require from throwing; the sheet then explains that
 * the build cannot open Snapchat's sign-in yet instead of crashing.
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

/** Native cookie reader; `document.cookie` cannot see the HttpOnly auth cookie. */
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

const ORIGIN_WHITELIST = snapchatOriginWhitelist();

/** False on web and older APKs without the browser or native cookies. */
export const snapchatBrowserAvailable =
  WebView !== null && CookieManager !== null;

function clearBrowserData(web: WebViewHandle | null = null) {
  void clearSnapchatBrowserData({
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

/** Log only the stage and a scrubbed line; never page content or cookies. */
function noteIssue(stage: string, cause: unknown) {
  try {
    console.warn(snapchatIssueLine(stage, cause));
  } catch {
    // Logging must never become a new crash path.
  }
}

function makeNonce(): string {
  return `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

type SnapchatLoginPhase = "signingIn" | "detected";

const EMPTY_READINESS: SnapchatSignInReadiness = {
  hasCookies: false,
  hasAuthCookie: false,
  signedInPage: false,
  ready: false,
};

/**
 * Snapchat's own sign-in page in the app's browser.
 *
 * The WebView presents the bridge's desktop Chrome user agent so Snapchat Web
 * serves the full login flow. The person signs in on Snapchat's real page
 * (username or email and password; Google blocks its sign-in here), then ppipac reads
 * the resulting Snapchat cookies through the native cookie reader and sends
 * them once to login/verify. No password ever reaches ppipac.
 */
export function SnapchatLoginSheet({
  visible,
  loginUrl = SNAPCHAT_LOGIN_URL,
  userAgent = SNAPCHAT_DEFAULT_LOGIN_CONFIG.userAgent,
  cookieDomains = SNAPCHAT_DEFAULT_LOGIN_CONFIG.cookieDomains,
  onCancel,
  onDone,
}: {
  visible: boolean;
  loginUrl?: string;
  userAgent?: string;
  cookieDomains?: readonly string[];
  onCancel: () => void;
  onDone: (
    session: SnapchatWebSession,
  ) => Promise<SnapchatConnectOutcome | void> | SnapchatConnectOutcome | void;
}) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [phase, setPhase] = useState<SnapchatLoginPhase>("signingIn");
  const [chromeHidden, setChromeHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reading, setReading] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [probeNonce, setProbeNonce] = useState(makeNonce);
  const [readiness, setReadiness] =
    useState<SnapchatSignInReadiness>(EMPTY_READINESS);
  const [recovery, setRecovery] = useState<SnapchatLoginRecovery>(
    SNAPCHAT_LOGIN_RECOVERY_INITIAL,
  );
  const recoveryRef = useRef(recovery);
  recoveryRef.current = recovery;
  const probeRef = useRef<SnapchatSessionProbe | null>(null);
  const cookieJarRef = useRef<SnapchatCookie[] | null>(null);
  const currentUrlRef = useRef(loginUrl || SNAPCHAT_LOGIN_URL);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const phaseRef = useRef<SnapchatLoginPhase>(phase);
  phaseRef.current = phase;
  const mountedRef = useRef(true);
  const activeCheck = useRef(0);
  const checking = useRef(false);
  const webRef = useRef<WebViewHandle | null>(null);

  const origins = snapchatCookieOrigins(cookieDomains);

  function updateRecovery(
    transform: (state: SnapchatLoginRecovery) => SnapchatLoginRecovery,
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

  function resetCaptureState() {
    probeRef.current = null;
    cookieJarRef.current = null;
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

  // Each opening starts a fresh log-in page; closing clears everything the
  // WebView kept. The captured cookies live only in memory and one request.
  useEffect(() => {
    if (!visible) {
      activeCheck.current += 1;
      checking.current = false;
      resetCaptureState();
      updateRecovery(snapchatRecoveryReset);
      setChromeHidden(false);
      return;
    }
    activeCheck.current += 1;
    checking.current = false;
    setChromeHidden(false);
    setPhase("signingIn");
    setProbeNonce(makeNonce());
    setLoading(true);
    setReading(false);
    resetCaptureState();
    updateRecovery(snapchatRecoveryReset);
    currentUrlRef.current = loginUrl || SNAPCHAT_LOGIN_URL;
    return () => {
      activeCheck.current += 1;
      checking.current = false;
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

  async function readCookies(): Promise<SnapchatCookie[]> {
    if (!CookieManager) return [];
    const jars: SnapchatCookieJar[] = [];
    for (const origin of origins) {
      try {
        jars.push({ origin, cookies: await CookieManager.get(origin, true) });
      } catch {
        // A read can fail mid-navigation; try the next origin.
      }
    }
    return harvestSnapchatCookies(jars);
  }

  function applyAuthState(
    nextProbe: SnapchatSessionProbe | null,
    cookies: SnapchatCookie[],
    url: string,
  ) {
    const nextReadiness = snapchatSignInReady(cookies, url, nextProbe);
    setReadiness(nextReadiness);
    if (nextReadiness.ready && phaseRef.current === "signingIn") {
      setTimedOut(false);
      setError(null);
      setPhase("detected");
    }
  }

  async function checkSession() {
    if (!CookieManager || checking.current) return;
    const generation = recoveryRef.current.generation;
    const token = activeCheck.current + 1;
    activeCheck.current = token;
    checking.current = true;
    try {
      const cookies = await readCookies();
      if (
        !visibleRef.current ||
        !mountedRef.current ||
        token !== activeCheck.current ||
        generation !== recoveryRef.current.generation
      ) {
        return;
      }
      cookieJarRef.current = cookies;
      applyAuthState(probeRef.current, cookies, currentUrlRef.current);
    } catch {
      // The next poll or navigation retries.
    } finally {
      if (token === activeCheck.current) checking.current = false;
    }
  }

  // Poll the page/cookie jar while signing in. The probe runs on Snapchat
  // pages and reports a cheap DOM/URL signal; the native cookie reader reads
  // the three Snapchat cookie origins.
  useEffect(() => {
    if (!visible || phase !== "signingIn" || recovery.stopped) return;
    const pollScript = snapchatPageProbeScript(probeNonce);
    const tick = () => {
      if (
        !visibleRef.current ||
        phaseRef.current !== "signingIn" ||
        recoveryRef.current.stopped
      ) {
        return;
      }
      if (snapchatPageUrl(currentUrlRef.current)) {
        injectScript("poll-probe", pollScript);
      }
      void checkSession();
    };
    const interval = setInterval(tick, SNAPCHAT_CAPTURE_POLL_MS);
    tick();
    const timeout = setTimeout(() => {
      if (visibleRef.current && phaseRef.current === "signingIn") {
        setTimedOut(true);
      }
    }, SNAPCHAT_CAPTURE_TIMEOUT_MS);
    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
    // `checkSession`/`injectScript` read refs and current state; restarting on
    // generation/nonce changes is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, phase, recovery.generation, recovery.stopped, probeNonce]);

  function handleMessage(event: WebViewMessageEvent) {
    try {
      const data = event?.nativeEvent?.data;
      if (typeof data !== "string") return;
      const parsed = parseSnapchatProbe(data, probeNonce);
      if (!parsed) return;
      probeRef.current = parsed;
      void checkSession();
    } catch (cause) {
      noteIssue("message", cause);
    }
  }

  function handleBrowserStopped(webGeneration: number, cause?: unknown) {
    const next = snapchatRecoveryProcessGone(recoveryRef.current, {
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
    activeCheck.current += 1;
    checking.current = false;
    clearBrowserData(webRef.current);
    setProbeNonce(makeNonce());
    resetCaptureState();
    currentUrlRef.current = loginUrl || SNAPCHAT_LOGIN_URL;
    setLoading(true);
    setReading(false);
    setPhase("signingIn");
    updateRecovery(snapchatRecoveryReloadStarted);
  }

  function cancel() {
    clearBrowserData(webRef.current);
    onCancel();
  }

  async function finish() {
    if (!CookieManager || reading) return;
    setReading(true);
    setError(null);
    try {
      const cookies = await readCookies();
      cookieJarRef.current = cookies;
      const ready = snapchatSignInReady(
        cookies,
        currentUrlRef.current,
        probeRef.current,
      );
      setReadiness(ready);
      if (cookies.length === 0 || !ready.hasAuthCookie) {
        setError(
          ready.signedInPage || cookies.length > 0
            ? t("snapchat.missingCookie")
            : t("snapchat.finishSignInHint"),
        );
        return;
      }
      const session = buildSnapchatWebSession(
        cookies,
        userAgent,
        currentUrlRef.current,
      );
      if (!session) {
        setError(t("snapchat.missingCookie"));
        return;
      }
      // Clear the WebView while it is still mounted; the parent closes the
      // sheet as soon as onDone succeeds.
      clearBrowserData(webRef.current);
      cookieJarRef.current = null;
      probeRef.current = null;
      const outcome = await onDone(session);
      if (outcome && outcome.ok === false && mountedRef.current) {
        setReadiness(EMPTY_READINESS);
        setError(
          outcome.error?.trim()
            ? outcome.error
            : t("snapchat.sessionRejected"),
        );
      }
    } catch (cause) {
      noteIssue("finish", cause);
      if (mountedRef.current) setError(t("snapchat.cookiesFailed"));
    } finally {
      if (mountedRef.current) setReading(false);
    }
  }

  if (!visible) return null;

  const Browser = snapchatBrowserAvailable ? WebView : null;
  const probeScript = snapchatPageProbeScript(probeNonce);
  const generation = recovery.generation;
  const hideChrome = !loginChromeVisible(chromeHidden);
  const showFloatingControls = loginFloatingControlsVisible(
    chromeHidden,
    phase,
  );
  const collapsedError = recovery.stopped
    ? t("snapchat.browserStoppedHint")
    : error;
  const collapsedNotice =
    collapsedError ??
    (timedOut && phase === "signingIn" ? t("snapchat.timeout") : null);
  const showFloatingNotice = loginFloatingIssueVisible(
    chromeHidden,
    phase,
    Boolean(collapsedNotice),
  );
  const floatingNoticeTone =
    recovery.stopped || (!collapsedError && timedOut) ? "warn" : "danger";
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
                  {t("snapchat.signInTitle")}
                </AppText>
                <IconButton
                  icon="close"
                  label={t("snapchat.hideHeader")}
                  onPress={() => setChromeHidden(true)}
                />
              </View>
              <View style={styles.notes}>
                <AppText variant="micro" style={styles.hint}>
                  {t("snapchat.hint")}
                </AppText>
                {!Browser ? (
                  <Notice tone="warn">{t("snapchat.unavailable")}</Notice>
                ) : recovery.stopped ? (
                  <Notice
                    tone="warn"
                    action={
                      <TextButton onPress={reloadBrowser}>
                        {t("snapchat.reload")}
                      </TextButton>
                    }
                  >
                    {t("snapchat.browserStoppedHint")}
                  </Notice>
                ) : null}
                {timedOut && phase === "signingIn" ? (
                  <Notice
                    tone="warn"
                    action={
                      <TextButton onPress={reloadBrowser}>
                        {t("snapchat.reload")}
                      </TextButton>
                    }
                  >
                    {t("snapchat.timeout")}
                  </Notice>
                ) : null}
                {error ? (
                  <Notice
                    tone="danger"
                    action={
                      recovery.stopped ? undefined : (
                        <TextButton onPress={reloadBrowser}>
                          {t("snapchat.reload")}
                        </TextButton>
                      )
                    }
                  >
                    {error}
                  </Notice>
                ) : null}
                {reading ? (
                  <Notice tone="offline">{t("snapchat.finishing")}</Notice>
                ) : null}
                {phase === "signingIn" ? (
                  <AppText variant="micro" style={styles.hint}>
                    {loading ? t("snapchat.loading") : t("snapchat.detecting")}
                  </AppText>
                ) : null}
                {phase === "signingIn" && readiness.hasAuthCookie ? (
                  <TextButton
                    onPress={() => void finish()}
                    disabled={reading}
                    color={colors.moss}
                  >
                    {t("common.done")}
                  </TextButton>
                ) : null}
              </View>
            </>
          )}
          {!Browser ? null : recovery.stopped ? (
            <View style={styles.stopped}>
              <AppText variant="meta">
                {t("snapchat.browserStoppedHint")}
              </AppText>
            </View>
          ) : (
            <View key="snapchat-browser-wrap" style={styles.webWrap}>
              <Browser
                key={`snapchat-browser-${generation}`}
                ref={webRef}
                style={styles.web}
                source={{ uri: loginUrl }}
                userAgent={userAgent}
                injectedJavaScript={probeScript}
                injectedJavaScriptForMainFrameOnly
                originWhitelist={ORIGIN_WHITELIST}
                onShouldStartLoadWithRequest={(request) => {
                  try {
                    const decision = classifySnapchatNavigation(
                      request?.url ?? "",
                      { isTopFrame: request?.isTopFrame !== false },
                    );
                    if (decision.kind === "allow") return true;
                    if (decision.kind === "googleSignIn") {
                      setError(t("snapchat.googleBlocked"));
                      return false;
                    }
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
                    updateRecovery(snapchatRecoveryLoadStarted);
                    if (phaseRef.current === "detected") return;
                    setLoading(true);
                    probeRef.current = null;
                    cookieJarRef.current = null;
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
                    if (snapchatPageUrl(currentUrlRef.current)) {
                      injectScript("page-probe", probeScript);
                    }
                    void checkSession();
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
                    if (snapchatPageUrl(currentUrlRef.current)) {
                      injectScript("nav-probe", probeScript);
                    }
                    void checkSession();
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
                    setError(t("snapchat.pageLoadFailed"));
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
                cacheEnabled
                // Google GSI / the captcha live in third-party frames and need
                // their cookies. Deliberately not incognito: on iOS that
                // selects a non-persistent store the native cookie reader
                // cannot see, and on Android it wipes the shared jar.
                thirdPartyCookiesEnabled
                saveFormDataDisabled
                // The sign-in gets its own WebView store; no cookies are shared
                // with the app's other WebViews and it is cleared on close.
                sharedCookiesEnabled={false}
                setSupportMultipleWindows={false}
                javaScriptCanOpenWindowsAutomatically={false}
                allowFileAccess={false}
                mixedContentMode="never"
              />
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
                    {t("snapchat.reload")}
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
                  {t("snapchat.detectedTitle")}
                </AppText>
                <AppText variant="meta" color={colors.moss}>
                  {t("snapchat.detectedFallback")}
                </AppText>
              </View>
              {error ? <Notice tone="danger">{error}</Notice> : null}
              {collapsedError && collapsedError !== error ? (
                <Notice tone="warn">{collapsedError}</Notice>
              ) : null}
              {reading ? (
                <Notice tone="offline">{t("snapchat.finishing")}</Notice>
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
                {t("snapchat.signInAgain")}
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
