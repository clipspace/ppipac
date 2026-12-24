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
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import type { Cookies } from "@react-native-cookies/cookies";
import { requireOptionalNativeModule } from "expo";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { WebViewMessageEvent, WebViewProps } from "react-native-webview";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import {
  SLACK_CAPTURE_POLL_MS,
  SLACK_CAPTURE_TIMEOUT_MS,
  SLACK_LOGIN_RECOVERY_INITIAL,
  SLACK_LOGIN_URL,
  SLACK_MOBILE_USER_AGENT,
  SLACK_PAGE_PROBE_SCRIPT,
  buildSlackWebSession,
  classifySlackNavigation,
  clearSlackBrowserData,
  normalizeSlackWorkspace,
  parseSlackSessionProbe,
  readSlackCookie,
  slackCookieOrigins,
  slackIssueLine,
  slackOriginWhitelist,
  slackRecoveryLoadStarted,
  slackRecoveryProcessGone,
  slackRecoveryReloadStarted,
  slackRecoveryReset,
  slackSessionError,
  slackSignInReady,
  slackSignedInUrl,
  slackWorkspaceLabel,
  type SlackLoginRecovery,
  type SlackSessionProbe,
  type SlackSignInReadiness,
  type SlackWebSession,
} from "@/lib/slack-session";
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
 * manual token/cookie fallback instead of crashing the accounts page.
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

/** `document.cookie` cannot see Slack's HttpOnly `d` cookie on iOS. */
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

const ORIGIN_WHITELIST = slackOriginWhitelist();

/** False on web and on older APKs without the browser or native cookies. */
export const slackBrowserAvailable =
  WebView !== null && CookieManager !== null;

/** Result the accounts screen returns so a rejected session stays in the sheet. */
export interface SlackConnectOutcome {
  ok: boolean;
  error?: string | null;
}

function clearBrowserData(web: WebViewHandle | null = null) {
  void clearSlackBrowserData({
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
    console.warn(slackIssueLine(stage, cause));
  } catch {
    // Logging must never become a new crash path.
  }
}

type SlackLoginPhase = "workspace" | "signingIn" | "detected";

const EMPTY_READINESS: SlackSignInReadiness = {
  hasToken: false,
  hasCookie: false,
  signedInPage: false,
  ready: false,
};

/**
 * Slack's own sign-in page in the app's browser.
 *
 * The person enters a workspace (or leaves it empty for Slack's sign-in page),
 * signs in on Slack's real page, and ppipac reads the resulting `xoxc` token
 * from the injected page probe and the `d` cookie through the native cookie
 * reader. Manual token/cookie paste remains available as a fallback for
 * older builds, unknown SSO setups, or when Slack changes its page.
 */
export function SlackLoginSheet({
  visible,
  initialWorkspace,
  onCancel,
  onDone,
  onFallback,
}: {
  visible: boolean;
  initialWorkspace?: string | null;
  onCancel: () => void;
  onDone: (
    session: SlackWebSession,
  ) => Promise<SlackConnectOutcome | void> | SlackConnectOutcome | void;
  onFallback: () => void;
}) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [phase, setPhase] = useState<SlackLoginPhase>("workspace");
  const [chromeHidden, setChromeHidden] = useState(false);
  const [workspaceInput, setWorkspaceInput] = useState("");
  const [startUrl, setStartUrl] = useState(SLACK_LOGIN_URL);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reading, setReading] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [captured, setCaptured] = useState<SlackWebSession | null>(null);
  const [readiness, setReadiness] =
    useState<SlackSignInReadiness>(EMPTY_READINESS);
  const [recovery, setRecovery] = useState<SlackLoginRecovery>(
    SLACK_LOGIN_RECOVERY_INITIAL,
  );
  const recoveryRef = useRef(recovery);
  recoveryRef.current = recovery;
  const probeRef = useRef<SlackSessionProbe | null>(null);
  const cookieJarRef = useRef<unknown | null>(null);
  const currentUrlRef = useRef(SLACK_LOGIN_URL);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const phaseRef = useRef<SlackLoginPhase>(phase);
  phaseRef.current = phase;
  const mountedRef = useRef(true);
  const activeCheck = useRef(0);
  const checking = useRef(false);
  const webRef = useRef<WebViewHandle | null>(null);

  function updateRecovery(
    transform: (state: SlackLoginRecovery) => SlackLoginRecovery,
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

  // Each opening starts on the workspace screen; closing clears everything the
  // WebView kept. The captured session lives only in memory and one request.
  useEffect(() => {
    if (!visible) {
      activeCheck.current += 1;
      checking.current = false;
      resetCaptureState();
      updateRecovery(slackRecoveryReset);
      setChromeHidden(false);
      return;
    }
    activeCheck.current += 1;
    checking.current = false;
    setChromeHidden(false);
    setPhase("workspace");
    setWorkspaceInput(initialWorkspace ?? "");
    setStartUrl(SLACK_LOGIN_URL);
    currentUrlRef.current = SLACK_LOGIN_URL;
    setLoading(false);
    setReading(false);
    resetCaptureState();
    updateRecovery(slackRecoveryReset);
    return () => {
      activeCheck.current += 1;
      checking.current = false;
      clearBrowserData(webRef.current);
    };
    // Only a visible/open transition resets the sheet; workspace edits must
    // survive re-renders.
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
    nextProbe: SlackSessionProbe | null,
    cookies: unknown,
    url: string,
  ) {
    const nextReadiness = slackSignInReady(nextProbe, cookies, url);
    setReadiness(nextReadiness);
    if (nextReadiness.ready && nextProbe) {
      const session = buildSlackWebSession(
        nextProbe,
        readSlackCookie(cookies),
        url,
      );
      if (session) {
        setCaptured(session);
        setTimedOut(false);
        setPhase("detected");
      }
    }
  }

  async function readCookiesForCurrentPage(): Promise<unknown | null> {
    if (!CookieManager) return null;
    const origins = slackCookieOrigins(currentUrlRef.current, probeRef.current);
    let fallback: unknown | null = null;
    for (const origin of origins) {
      try {
        const cookies = await CookieManager.get(origin, true);
        if (readSlackCookie(cookies).ok) return cookies;
        if (fallback === null) fallback = cookies;
      } catch {
        // A read can fail mid-navigation; try the next origin.
      }
    }
    return fallback;
  }

  async function checkSession() {
    if (!CookieManager || checking.current) return;
    const generation = recoveryRef.current.generation;
    const token = activeCheck.current + 1;
    activeCheck.current = token;
    checking.current = true;
    try {
      const cookies = await readCookiesForCurrentPage();
      if (
        !visibleRef.current ||
        !mountedRef.current ||
        token !== activeCheck.current ||
        generation !== recoveryRef.current.generation
      ) {
        return;
      }
      if (cookies !== null) cookieJarRef.current = cookies;
      applyAuthState(probeRef.current, cookies, currentUrlRef.current);
    } catch {
      // The next poll or navigation retries; the Done button stays off until
      // token, cookie and page agree.
    } finally {
      if (token === activeCheck.current) checking.current = false;
    }
  }

  // Poll the page/cookie jar while signing in. The injected script runs on
  // loads and every tick while the URL looks signed in; the native cookie
  // reader checks the `d` cookie across the app/team origins.
  useEffect(() => {
    if (!visible || phase !== "signingIn") return;
    const tick = () => {
      if (!visibleRef.current || phaseRef.current !== "signingIn") return;
      if (slackSignedInUrl(currentUrlRef.current)) {
        injectScript("poll-probe", SLACK_PAGE_PROBE_SCRIPT);
      }
      void checkSession();
    };
    const interval = setInterval(tick, SLACK_CAPTURE_POLL_MS);
    tick();
    const timeout = setTimeout(() => {
      if (visibleRef.current && phaseRef.current === "signingIn") {
        setTimedOut(true);
      }
    }, SLACK_CAPTURE_TIMEOUT_MS);
    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
    // `checkSession`/`injectScript` read refs and current state; restarting on
    // generation changes is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, phase, startUrl, recovery.generation]);

  function handleMessage(event: WebViewMessageEvent) {
    try {
      const data = event?.nativeEvent?.data;
      if (typeof data !== "string") return;
      const parsed = parseSlackSessionProbe(data);
      if (!parsed) return;
      probeRef.current = parsed;
      // The probe's URL is informational only; readiness always uses the
      // WebView's actual navigation URL so a page cannot spoof it.
      void checkSession();
    } catch (cause) {
      noteIssue("message", cause);
    }
  }

  function handleBrowserStopped(webGeneration: number, cause?: unknown) {
    const next = slackRecoveryProcessGone(recoveryRef.current, {
      visible: visibleRef.current && mountedRef.current,
      generation: webGeneration,
    });
    if (next === recoveryRef.current) return;
    if (cause !== undefined) noteIssue("render-process", cause);
    recoveryRef.current = next;
    setRecovery(next);
    setLoading(false);
  }

  function startBrowser() {
    if (!slackBrowserAvailable) {
      setError(t("slack.unavailable"));
      return;
    }
    const result = normalizeSlackWorkspace(workspaceInput);
    if (!result.ok) {
      setError(t("slack.workspaceInvalid"));
      return;
    }
    activeCheck.current += 1;
    checking.current = false;
    resetCaptureState();
    updateRecovery(slackRecoveryReset);
    setStartUrl(result.url);
    currentUrlRef.current = result.url;
    setLoading(true);
    setReading(false);
    setPhase("signingIn");
  }

  function reloadBrowser() {
    activeCheck.current += 1;
    checking.current = false;
    resetCaptureState();
    currentUrlRef.current = startUrl;
    setLoading(true);
    setReading(false);
    setPhase("signingIn");
    updateRecovery(slackRecoveryReloadStarted);
  }

  function cancel() {
    clearBrowserData(webRef.current);
    onCancel();
  }

  function useManualFallback() {
    clearBrowserData(webRef.current);
    onFallback();
  }

  async function finish() {
    if (!CookieManager || reading) return;
    setReading(true);
    setError(null);
    try {
      const currentProbe = probeRef.current;
      if (!currentProbe) {
        setError(missingSessionError(readiness));
        return;
      }
      let cookies = cookieJarRef.current;
      let cookieResult = readSlackCookie(cookies);
      if (!cookieResult.ok) {
        cookies = await readCookiesForCurrentPage();
        cookieJarRef.current = cookies;
        cookieResult = readSlackCookie(cookies);
      }
      const ready = slackSignInReady(
        currentProbe,
        cookies,
        currentUrlRef.current,
      );
      setReadiness(ready);
      if (!ready.ready) {
        if (!ready.signedInPage) setError(t("slack.finishSignInHint"));
        else if (!ready.hasCookie) setError(t("slack.missingCookie"));
        else setError(t("slack.missingToken"));
        return;
      }
      const session = buildSlackWebSession(
        currentProbe,
        cookieResult,
        currentUrlRef.current,
      );
      if (!session) {
        setError(t("slack.missingToken"));
        return;
      }
      // Clear the WebView while it is still mounted; the parent closes the
      // sheet as soon as onDone succeeds and would detach the ref first.
      clearBrowserData(webRef.current);
      cookieJarRef.current = null;
      probeRef.current = null;
      const outcome = await onDone(session);
      if (outcome && outcome.ok === false) {
        setCaptured(null);
        setReadiness(EMPTY_READINESS);
        setError(
          outcome.error?.trim()
            ? outcome.error
            : slackSessionError(outcome.error) ?? t("slack.sessionRejected"),
        );
      }
    } catch (cause) {
      noteIssue("finish", cause);
      setError(t("slack.cookiesFailed"));
    } finally {
      setReading(false);
    }
  }

  if (!visible) return null;

  function missingSessionError(current: SlackSignInReadiness): string {
    if (!current.signedInPage) return t("slack.finishSignInHint");
    if (!current.hasCookie) return t("slack.missingCookie");
    if (!current.hasToken) return t("slack.missingToken");
    return t("slack.notSignedIn");
  }

  const Browser = slackBrowserAvailable ? WebView : null;
  const generation = recovery.generation;
  const workspaceLabel = captured ? slackWorkspaceLabel(captured) : null;
  const hideChrome = !loginChromeVisible(chromeHidden);
  const showFloatingControls = loginFloatingControlsVisible(
    chromeHidden,
    phase,
  );
  const collapsedError = recovery.stopped
    ? t("slack.browserStoppedHint")
    : error;
  const collapsedNotice =
    collapsedError ??
    (timedOut && phase === "signingIn" ? t("slack.timeout") : null);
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

  if (phase === "workspace") {
    return (
      <Modal
        visible
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={cancel}
      >
        <View
          style={[
            styles.safe,
            { paddingTop: insets.top, paddingBottom: insets.bottom },
          ]}
        >
          <View style={styles.header}>
            <IconButton
              icon="back"
              label={t("common.back")}
              onPress={cancel}
            />
            <AppText variant="section" style={styles.headerTitle}>
              {t("slack.signInTitle")}
            </AppText>
            <IconButton
              icon="close"
              label={t("common.cancel")}
              onPress={cancel}
            />
          </View>
          <ScrollView
            contentContainerStyle={styles.workspaceForm}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.intro}>
              <AppText variant="title">{t("slack.signInTitle")}</AppText>
              <AppText variant="meta">{t("slack.hint")}</AppText>
            </View>
            {!Browser ? (
              <Notice tone="warn">{t("slack.unavailable")}</Notice>
            ) : null}
            <Field
              label={t("slack.workspaceLabel")}
              appearance="filled"
              value={workspaceInput}
              onChangeText={(value) => {
                setWorkspaceInput(value);
                if (error) setError(null);
              }}
              placeholder={t("slack.workspacePlaceholder")}
              hint={t("slack.workspaceHelp")}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              onSubmitEditing={startBrowser}
              editable={!reading}
            />
            {error ? <Notice tone="danger">{error}</Notice> : null}
            <Button
              variant="signal"
              onPress={startBrowser}
              disabled={!Browser}
              loading={false}
            >
              <AppText variant="button" color={colors.accentInk}>
                {t("connections.login.continue")}
              </AppText>
            </Button>
            <TextButton onPress={useManualFallback} color={colors.moss}>
              {t("slack.manualFallback")}
            </TextButton>
            <TextButton onPress={cancel} color={colors.moss}>
              {t("common.cancel")}
            </TextButton>
          </ScrollView>
        </View>
      </Modal>
    );
  }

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
                  {t("slack.signInTitle")}
                </AppText>
                <IconButton
                  icon="close"
                  label={t("slack.hideHeader")}
                  onPress={() => setChromeHidden(true)}
                />
              </View>
              <View style={styles.notes}>
                <AppText variant="micro" style={styles.hint}>
                  {t("slack.hint")}
                </AppText>
                {!Browser ? (
                  <Notice tone="warn">{t("slack.unavailable")}</Notice>
                ) : recovery.stopped ? (
                  <Notice
                    tone="warn"
                    action={
                      <TextButton onPress={reloadBrowser}>
                        {t("slack.reload")}
                      </TextButton>
                    }
                  >
                    {t("slack.browserStoppedHint")}
                  </Notice>
                ) : null}
                {timedOut && phase === "signingIn" ? (
                  <Notice
                    tone="warn"
                    action={
                      <TextButton onPress={reloadBrowser}>
                        {t("slack.reload")}
                      </TextButton>
                    }
                  >
                    {t("slack.timeout")}
                  </Notice>
                ) : null}
                {error ? <Notice tone="danger">{error}</Notice> : null}
                {phase === "signingIn" && !captured ? (
                  <AppText variant="micro" style={styles.hint}>
                    {t("slack.detecting")}
                  </AppText>
                ) : null}
                {phase === "signingIn" ? (
                  <TextButton onPress={useManualFallback} color={colors.moss}>
                    {t("slack.manualFallback")}
                  </TextButton>
                ) : null}
              </View>
            </>
          )}
          {!Browser ? null : (
            <View key="slack-browser-wrap" style={styles.webWrap}>
              <Browser
                key={`slack-browser-${generation}`}
                ref={webRef}
                style={styles.web}
                source={{ uri: startUrl }}
                userAgent={SLACK_MOBILE_USER_AGENT}
                injectedJavaScript={SLACK_PAGE_PROBE_SCRIPT}
                injectedJavaScriptForMainFrameOnly
                originWhitelist={ORIGIN_WHITELIST}
                onShouldStartLoadWithRequest={(request) => {
                  try {
                    const decision = classifySlackNavigation(
                      request?.url ?? "",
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
                    updateRecovery(slackRecoveryLoadStarted);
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
                    injectScript("page-probe", SLACK_PAGE_PROBE_SCRIPT);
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
                    if (
                      slackSignedInUrl(currentUrlRef.current) ||
                      probeRef.current !== null
                    ) {
                      injectScript("nav-probe", SLACK_PAGE_PROBE_SCRIPT);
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
                    setError(t("slack.pageLoadFailed"));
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
                cacheEnabled={false}
                // Not `incognito`: on iOS that selects WKWebsiteDataStore's
                // non-persistent store while RNCookieManagerIOS reads the
                // default store, so the native reader could never see `d`.
                // The sheet keeps its own sandbox and clears the store on
                // close/success.
                saveFormDataDisabled
                // No cookies are shared with other WebViews; the Slack sign-in
                // gets its own sandbox and is cleared on close.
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
                  icon="copy"
                  label={t("slack.manualFallback")}
                  onPress={useManualFallback}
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
                    {t("slack.reload")}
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
                  {t("slack.detectedTitle")}
                </AppText>
                <AppText variant="meta" color={colors.moss}>
                  {workspaceLabel
                    ? t("slack.detectedWorkspace", {
                        workspace: workspaceLabel,
                      })
                    : t("slack.detectedFallback")}
                </AppText>
              </View>
              {error ? <Notice tone="danger">{error}</Notice> : null}
              {collapsedError && collapsedError !== error ? (
                <Notice tone="warn">{collapsedError}</Notice>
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
                {t("slack.signInAgain")}
              </TextButton>
              <TextButton
                onPress={useManualFallback}
                disabled={reading}
                color={colors.moss}
              >
                {t("slack.manualFallback")}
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
  workspaceForm: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 32,
    gap: 16,
  },
  intro: { gap: 8 },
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
