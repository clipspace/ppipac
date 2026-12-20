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
  Modal,
  Platform,
  StyleSheet,
  View,
} from "react-native";
import type { Cookies } from "@react-native-cookies/cookies";
import { requireOptionalNativeModule } from "expo";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { WebViewMessageEvent, WebViewProps } from "react-native-webview";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import {
  INSTAGRAM_BROWSER_STOPPED_HINT,
  INSTAGRAM_FINISH_SIGN_IN_HINT,
  INSTAGRAM_LOGIN_CLICK_SCRIPT,
  INSTAGRAM_LOGIN_RECOVERY_INITIAL,
  INSTAGRAM_LOGIN_URL,
  INSTAGRAM_MOBILE_USER_AGENT,
  INSTAGRAM_NOT_SIGNED_IN,
  INSTAGRAM_PAGE_PROBE_SCRIPT,
  INSTAGRAM_PAGE_PROBE_TYPE,
  INSTAGRAM_PASSKEY_BLOCKED_HINT,
  INSTAGRAM_PASSKEY_BLOCKED_SCRIPT,
  INSTAGRAM_PASSWORD_ONLY_HINT,
  INSTAGRAM_WEB_ORIGIN,
  instagramFloatingBackVisible,
  instagramHostAllowed,
  instagramIssueLine,
  instagramLoginChromeVisible,
  clearInstagramBrowserData,
  instagramLoginClickNeeded,
  instagramLoginDetection,
  instagramLoginPhase,
  instagramOriginWhitelist,
  instagramRecoveryLoadStarted,
  instagramRecoveryProcessGone,
  instagramRecoveryReloadStarted,
  instagramRecoveryReset,
  instagramSignInReady,
  isInstagramPasskeyBlockedMessage,
  readInstagramSession,
  type InstagramLoginRecovery,
  type InstagramPageState,
  type InstagramWebSession,
} from "@/lib/instagram-session";
import { motion } from "@/lib/motion";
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
 * the APK, so an older build has no `RNCWebViewModule`. Asking for the module
 * first keeps the require from throwing; the sheet then explains the
 * fallback instead of crashing the accounts page.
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

/**
 * The cookie reader is native too. `document.cookie` cannot see Instagram's
 * HttpOnly `sessionid`, so without this module there is no honest way to
 * finish a browser sign-in.
 */
function loadCookieManager(): CookieManagerModule | null {
  if (Platform.OS === "web") return null;
  try {
    const native =
      Platform.OS === "ios"
        ? requireOptionalNativeModule("RNCookieManagerIOS")
        : requireOptionalNativeModule("RNCookieManagerAndroid");
    if (!native) return null;
    // Metro's require returns the CommonJS exports directly (the package has
    // no `.default`), so the object is the cookie manager itself.
    return require("@react-native-cookies/cookies") as CookieManagerModule;
  } catch {
    return null;
  }
}

const WebView = loadWebView();
const CookieManager = loadCookieManager();

const ORIGIN_WHITELIST = instagramOriginWhitelist();

/**
 * Navigation events arrive in bursts while a page loads, and Instagram sets its
 * cookies across several redirects. Waiting for a quiet moment keeps a
 * half-loaded page from being read as the final state.
 */
const SESSION_CHECK_DEBOUNCE_MS = 700;

/** False on the web and on every APK that predates the browser or its cookies. */
export const instagramBrowserAvailable =
  WebView !== null && CookieManager !== null;

/**
 * Drop what the browser kept. The cookie store holds the signed-in session,
 * but DOM storage, form data and the WebView disk cache can retain it too, so
 * all of them are cleared when the sheet closes, after both a success and a
 * cancel. It is the WebView's own store on both platforms, not a copy shared
 * with another browser.
 */
function clearBrowserData(web: WebViewHandle | null = null) {
  void clearInstagramBrowserData({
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

/** Log only the stage and a scrubbed error line; never page content or cookies. */
function noteIssue(stage: string, cause: unknown) {
  try {
    console.warn(instagramIssueLine(stage, cause));
  } catch {
    // Logging must never become a new crash path.
  }
}

/**
 * Instagram's own sign-in page in the app's browser.
 *
 * The page is the real Instagram site: the person types or pastes their
 * password there, solves Instagram's captcha or challenge if it asks, and
 * ppipac only reads the resulting cookies. No password field of ours exists,
 * navigation stays on Instagram hosts, and the WebView shares no cookies with
 * the rest of the app.
 *
 * Native autofill/credential-manager suggestions are disabled in the patched
 * WebView (see patches/react-native-webview+14.0.1.patch). That intentionally
 * also covers the page's virtual HTML password/OTP fields: on Android, a
 * password manager's autofill popup over WebView can crash the app process, so
 * the trade-off is manual typing/pasting plus 2FA instead of that popup.
 */
export function InstagramLoginSheet({
  visible,
  onCancel,
  onDone,
}: {
  visible: boolean;
  onCancel: () => void;
  onDone: (session: InstagramWebSession) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reading, setReading] = useState(false);
  // Tapping the header X collapses the header and hint block so the Instagram
  // page fills the screen. Starting a new opening brings the chrome back.
  const [chromeHidden, setChromeHidden] = useState(false);
  // Generation, renderer-stopped status and auth readiness live in one pure
  // state machine so reload/termination races are testable.
  const [recovery, setRecovery] = useState<InstagramLoginRecovery>(
    INSTAGRAM_LOGIN_RECOVERY_INITIAL,
  );
  const [passkeyBlocked, setPasskeyBlocked] = useState(false);
  const recoveryRef = useRef(recovery);
  recoveryRef.current = recovery;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const mountedRef = useRef(true);
  const openedOnce = useRef(false);
  const activeCheck = useRef(0);
  const checking = useRef(false);
  const checkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const webRef = useRef<WebViewHandle | null>(null);
  const currentUrl = useRef(INSTAGRAM_LOGIN_URL);
  const pageRef = useRef<InstagramPageState | null>(null);
  const lastCookiesRef = useRef<unknown | null>(null);
  const loginClickTried = useRef(false);
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const compact = useSharedValue(0);
  const detection = recovery.detection;
  const readiness = recovery.readiness;
  const phase = instagramLoginPhase(detection, readiness);

  function updateRecovery(
    transform: (state: InstagramLoginRecovery) => InstagramLoginRecovery,
  ) {
    const next = transform(recoveryRef.current);
    if (next === recoveryRef.current) return;
    recoveryRef.current = next;
    setRecovery(next);
  }

  function clearSessionCheckTimer() {
    if (checkTimer.current !== null) {
      clearTimeout(checkTimer.current);
      checkTimer.current = null;
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Each opening starts clean; each closing drops the cookies the browser set.
  // The session handed to `onDone` lives only in memory and in one request.
  useEffect(() => {
    if (!visible) {
      activeCheck.current += 1;
      checking.current = false;
      updateRecovery(instagramRecoveryReset);
      setPasskeyBlocked(false);
      setChromeHidden(false);
      compact.value = 0;
      return;
    }
    activeCheck.current += 1;
    checking.current = false;
    setError(null);
    setLoading(true);
    if (openedOnce.current) {
      updateRecovery(instagramRecoveryReloadStarted);
    } else {
      updateRecovery(instagramRecoveryReset);
    }
    openedOnce.current = true;
    setPasskeyBlocked(false);
    setChromeHidden(false);
    compact.value = 0;
    currentUrl.current = INSTAGRAM_LOGIN_URL;
    pageRef.current = null;
    lastCookiesRef.current = null;
    loginClickTried.current = false;
    return () => {
      clearSessionCheckTimer();
      clearBrowserData(webRef.current);
    };
  }, [compact, visible]);

  // Android's hardware back closes and cancels the same way the back arrow
  // does, even after the header is collapsed to fullscreen Instagram.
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

  // Fullscreen while signing in; once cookies and page agree, shrink to the
  // compact confirmation panel. Reduced motion jumps straight to the state.
  useEffect(() => {
    const target = phase === "signedIn" ? 1 : 0;
    if (reducedMotion) {
      compact.value = target;
    } else {
      compact.value = withTiming(target, {
        duration: motion.duration.base,
        easing: motion.easing.out,
      });
    }
  }, [compact, phase, reducedMotion]);

  const fullscreenStyle = useAnimatedStyle(() => ({
    opacity: 1 - compact.value,
  }));

  const confirmationStyle = useAnimatedStyle(() => ({
    opacity: compact.value,
    transform: [{ translateY: (1 - compact.value) * 140 }],
  }));

  function applyAuthState(cookies: unknown, page: InstagramPageState | null) {
    const nextDetection = instagramLoginDetection(cookies);
    const nextReadiness = instagramSignInReady(cookies, page);
    updateRecovery((state) => ({
      ...state,
      detection: nextDetection,
      readiness: nextReadiness,
    }));
  }

  /**
   * Read the jar after a navigation and remember whether it holds a session.
   * One read runs at a time: navigation events come in bursts, and a stale
   * answer must not overwrite a newer one. A read started before a reload is
   * dropped by its generation/token check.
   */
  async function checkSession() {
    if (!CookieManager || checking.current) return;
    const generation = recoveryRef.current.generation;
    const token = activeCheck.current + 1;
    activeCheck.current = token;
    checking.current = true;
    try {
      const cookies = await CookieManager.get(INSTAGRAM_WEB_ORIGIN, true);
      if (
        !visibleRef.current ||
        !mountedRef.current ||
        token !== activeCheck.current ||
        generation !== recoveryRef.current.generation
      ) {
        return;
      }
      lastCookiesRef.current = cookies;
      applyAuthState(cookies, pageRef.current);
    } catch {
      // A read can fail mid-navigation. The next navigation retries; the
      // button simply stays off until one succeeds.
    } finally {
      if (token === activeCheck.current) checking.current = false;
    }
  }

  /** Debounced check: the last navigation wins, not every redirect. */
  function scheduleSessionCheck() {
    clearSessionCheckTimer();
    checkTimer.current = setTimeout(() => {
      checkTimer.current = null;
      void checkSession();
    }, SESSION_CHECK_DEBOUNCE_MS);
  }

  /** Injecting into a WebView that is tearing down must not crash the sheet. */
  function injectScript(stage: string, script: string) {
    try {
      webRef.current?.injectJavaScript(script);
    } catch (cause) {
      noteIssue(stage, cause);
    }
  }

  /**
   * The injected probe reports what the loaded page actually shows. It drives
   * both the one-time login click on the landing page and the Done-button
   * readiness, so stale cookies alone never enable finish.
   */
  function handlePageProbe(raw: string) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") return;
    const record = parsed as Record<string, unknown>;
    if (record.type !== INSTAGRAM_PAGE_PROBE_TYPE) return;

    const page: InstagramPageState = {
      url:
        typeof record.url === "string" && record.url
          ? record.url
          : currentUrl.current,
      hasLoginLink: record.hasLoginLink === true,
      loginLinkText:
        typeof record.loginLinkText === "string" ? record.loginLinkText : null,
      hasLoginForm: record.hasLoginForm === true,
      hasProfileLink: record.hasProfileLink === true,
      pageText: typeof record.pageText === "string" ? record.pageText : null,
    };
    pageRef.current = page;

    if (lastCookiesRef.current !== null) {
      applyAuthState(lastCookiesRef.current, page);
    }
    if (instagramLoginClickNeeded(page, loginClickTried.current)) {
      loginClickTried.current = true;
      injectScript("login-click", INSTAGRAM_LOGIN_CLICK_SCRIPT);
    }
  }

  function handleMessage(event: WebViewMessageEvent) {
    try {
      const data = event?.nativeEvent?.data;
      if (typeof data !== "string") return;
      if (isInstagramPasskeyBlockedMessage(data)) {
        setPasskeyBlocked(true);
        return;
      }
      handlePageProbe(data);
    } catch (cause) {
      // A malformed native message must not take down the accounts screen.
      noteIssue("message", cause);
    }
  }

  /**
   * Android/iOS can kill the WebView renderer (the library reports it instead
   * of letting the process die). Ignore the false termination iOS fires on a
   * normal unmount or reload key change; only surface a real stop for the
   * current visible generation.
   */
  function handleBrowserStopped(webGeneration: number, cause?: unknown) {
    const next = instagramRecoveryProcessGone(recoveryRef.current, {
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
    clearSessionCheckTimer();
    activeCheck.current += 1;
    checking.current = false;
    loginClickTried.current = false;
    pageRef.current = null;
    lastCookiesRef.current = null;
    currentUrl.current = INSTAGRAM_LOGIN_URL;
    setError(null);
    setLoading(true);
    setPasskeyBlocked(false);
    updateRecovery(instagramRecoveryReloadStarted);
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
      // `useWebKit` reads the WebView's own store on iOS (HttpOnly included);
      // Android always reads the WebView cookie manager.
      const cookies = await CookieManager.get(INSTAGRAM_WEB_ORIGIN, true);
      lastCookiesRef.current = cookies;
      const ready = instagramSignInReady(cookies, pageRef.current);
      applyAuthState(cookies, pageRef.current);
      if (!ready.ready) {
        setError(
          ready.needsPageSignIn
            ? INSTAGRAM_FINISH_SIGN_IN_HINT
            : INSTAGRAM_NOT_SIGNED_IN,
        );
        return;
      }
      const result = readInstagramSession(cookies);
      if (!result.ok) {
        // `sessionid` + `ds_user_id` can land before `csrftoken`; the person is
        // signed in, the page just has not finished writing the jar.
        setError(
          result.missing.includes("csrftoken")
            ? "Instagram is still finishing the sign-in. Wait a moment, then tap Done again."
            : INSTAGRAM_NOT_SIGNED_IN,
        );
        return;
      }
      clearBrowserData(webRef.current);
      onDone(result.session);
    } catch {
      setError("Could not read Instagram's cookies. Try again.");
    } finally {
      setReading(false);
    }
  }

  if (!visible) return null;

  // A local binding lets the JSX condition narrow the value: the availability
  // flag alone does not narrow `WebView`.
  const Browser = instagramBrowserAvailable ? WebView : null;

  const hideChrome = !instagramLoginChromeVisible(chromeHidden);
  const showFloatingBack = instagramFloatingBackVisible(chromeHidden, phase);
  const collapsedIssue = recovery.stopped
    ? INSTAGRAM_BROWSER_STOPPED_HINT
    : error;
  const showFloatingNotice =
    chromeHidden && phase === "signingIn" && Boolean(collapsedIssue);
  const generation = recovery.generation;
  // Below Instagram's own header controls so the pill never covers its back or
  // close button, while staying inside the top safe area.
  const floatingTop = insets.top + 56;

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={cancel}
    >
      <View style={styles.safe}>
        <Animated.View
          style={[
            styles.fullscreen,
            {
              paddingTop: insets.top,
              paddingBottom: chromeHidden ? 0 : insets.bottom,
            },
            fullscreenStyle,
          ]}
          pointerEvents={phase === "signedIn" ? "none" : "auto"}
          accessibilityElementsHidden={phase === "signedIn"}
          importantForAccessibility={
            phase === "signedIn" ? "no-hide-descendants" : "auto"
          }
        >
          {hideChrome ? null : (
            <>
              <View style={styles.header}>
                <IconButton icon="back" label="Back" onPress={cancel} />
                <AppText variant="section" style={styles.headerTitle}>
                  Sign in to Instagram
                </AppText>
                <IconButton
                  icon="close"
                  label="Hide header"
                  onPress={() => setChromeHidden(true)}
                />
              </View>
              <View style={styles.notes}>
                <AppText variant="micro" style={styles.hint}>
                  Instagram's own page opens here. If it shows a captcha or a
                  security check, solve it in the page. ppipac never sees your
                  password.
                </AppText>
                {/*
                  Android's WebView cannot complete WebAuthn for instagram.com:
                  the FOR_APP bridge needs Digital Asset Links that Instagram
                  does not publish for ppipac. A pre-load script removes the
                  passkey surface so the page offers its password form instead.
                */}
                <AppText variant="micro" style={styles.hint}>
                  {INSTAGRAM_PASSWORD_ONLY_HINT}
                </AppText>
                {passkeyBlocked ? (
                  <Notice tone="warn">{INSTAGRAM_PASSKEY_BLOCKED_HINT}</Notice>
                ) : null}
                {readiness.needsPageSignIn ? (
                  <Notice tone="warn">{INSTAGRAM_FINISH_SIGN_IN_HINT}</Notice>
                ) : null}
                {recovery.stopped ? (
                  <Notice
                    tone="warn"
                    action={
                      <TextButton onPress={reloadBrowser}>Reload</TextButton>
                    }
                  >
                    {INSTAGRAM_BROWSER_STOPPED_HINT}
                  </Notice>
                ) : null}
                {error ? <Notice tone="danger">{error}</Notice> : null}
              </View>
            </>
          )}
          {!Browser ? (
            <View style={styles.noBrowser}>
              <Notice tone="warn">
                This app build cannot open Instagram's sign-in yet. Update the
                app.
              </Notice>
            </View>
          ) : (
            <View style={styles.webWrap}>
              <Browser
                key={`instagram-browser-${generation}`}
                ref={webRef}
                style={styles.web}
                source={{ uri: INSTAGRAM_LOGIN_URL }}
                userAgent={INSTAGRAM_MOBILE_USER_AGENT}
                injectedJavaScriptBeforeContentLoaded={
                  INSTAGRAM_PASSKEY_BLOCKED_SCRIPT
                }
                injectedJavaScriptBeforeContentLoadedForMainFrameOnly
                originWhitelist={ORIGIN_WHITELIST}
                onShouldStartLoadWithRequest={(request) => {
                  try {
                    return instagramHostAllowed(request?.url ?? "");
                  } catch (cause) {
                    noteIssue("navigation", cause);
                    return false;
                  }
                }}
                onLoadStart={() => {
                  try {
                    // A stale WebView from before a reload must not reset the
                    // fresh generation's state.
                    if (generation !== recoveryRef.current.generation) return;
                    updateRecovery(instagramRecoveryLoadStarted);
                    setLoading(true);
                    // A new document invalidates the previous page probe; wait
                    // for the new probe before trusting cookies again.
                    pageRef.current = null;
                    lastCookiesRef.current = null;
                    setPasskeyBlocked(false);
                  } catch (cause) {
                    noteIssue("load-start", cause);
                  }
                }}
                onLoadEnd={(event) => {
                  try {
                    if (generation !== recoveryRef.current.generation) return;
                    setLoading(false);
                    currentUrl.current =
                      event?.nativeEvent?.url || currentUrl.current;
                    scheduleSessionCheck();
                    injectScript("page-probe", INSTAGRAM_PAGE_PROBE_SCRIPT);
                  } catch (cause) {
                    noteIssue("load-end", cause);
                  }
                }}
                onNavigationStateChange={(state) => {
                  try {
                    if (generation !== recoveryRef.current.generation) return;
                    if (typeof state?.url === "string" && state.url) {
                      currentUrl.current = state.url;
                    }
                    scheduleSessionCheck();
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
                    setError(
                      "The Instagram page could not load. Check the connection and try again.",
                    );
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
                incognito
                saveFormDataDisabled
                // No cookies are shared with the captcha browser or any other
                // WebView; the sign-in gets its own sandbox.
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
        </Animated.View>

        {showFloatingBack ? (
          <View style={[styles.floatingBack, { top: floatingTop }]}>
            <View style={styles.floatingBackSurface}>
              <IconButton icon="back" label="Back" onPress={cancel} />
            </View>
          </View>
        ) : null}

        {showFloatingNotice && collapsedIssue ? (
          <View style={[styles.floatingNotice, { top: floatingTop }]}>
            <View style={styles.floatingNoticeSurface}>
              <Notice
                tone={recovery.stopped ? "warn" : "danger"}
                action={
                  <TextButton onPress={reloadBrowser}>Reload</TextButton>
                }
              >
                {collapsedIssue}
              </Notice>
            </View>
          </View>
        ) : null}

        <Animated.View
          style={[styles.confirmRoot, confirmationStyle]}
          pointerEvents={phase === "signedIn" ? "auto" : "none"}
          accessibilityElementsHidden={phase !== "signedIn"}
          importantForAccessibility={
            phase !== "signedIn" ? "no-hide-descendants" : "auto"
          }
        >
          <View
            style={[
              styles.confirmCard,
              { paddingBottom: Math.max(insets.bottom, 20) },
            ]}
          >
            <View style={styles.confirmBadge}>
              <Icon name="check" size={22} color={colors.accentInk} />
            </View>
            <View style={styles.confirmCopy}>
              <AppText variant="title">Signed in on Instagram</AppText>
              <AppText variant="meta" color={colors.moss}>
                {detection.username
                  ? `@${detection.username}`
                  : "Tap Done to finish connecting this account."}
              </AppText>
            </View>
            {error ? <Notice tone="danger">{error}</Notice> : null}
            <Button
              variant="signal"
              onPress={() => void finish()}
              loading={reading}
              disabled={!Browser || !readiness.ready}
            >
              <AppText variant="button" color={colors.accentInk}>
                Done
              </AppText>
            </Button>
            <TextButton onPress={cancel} color={colors.moss}>
              Cancel
            </TextButton>
          </View>
        </Animated.View>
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
  noBrowser: {
    paddingHorizontal: 20,
    paddingTop: 8,
  },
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
  floatingBackSurface: {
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
    left: 64,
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
