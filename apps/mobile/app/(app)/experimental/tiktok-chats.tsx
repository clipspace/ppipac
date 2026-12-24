/**
 * TikTok messages fallback: TikTok has no maintained OSS DM API, so this
 * screen opens TikTok's own web inbox in a persistent WebView. It is labeled
 * honestly as TikTok's web inbox, not the unified ppipac inbox, with no
 * notifications or push integration.
 */

import { useEffect, useRef, useState, type ComponentType, type Ref } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Platform,
  StyleSheet,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { requireOptionalNativeModule } from "expo";
import type { WebViewProps } from "react-native-webview";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { useI18n } from "@/lib/i18n";
import { createStyles, useThemeVersion, colors, radius, space } from "@/lib/theme";
import {
  classifyTikTokNavigation,
  TIKTOK_BANNER_KEYS as K,
  TIKTOK_WEB_INBOX_URL,
  tiktokExternalUrl,
  tiktokOriginWhitelist,
} from "@/lib/tiktok-webview";

type WebViewHandle = {
  goBack?: () => void;
  reload?: () => void;
};

type WebViewComponent = ComponentType<
  WebViewProps & { ref?: Ref<WebViewHandle> }
>;

/**
 * The WebView is a native module and the JS ships over OTA independently of
 * the APK, so an older build has no `RNCWebViewModule`. Asking for the module
 * first keeps the require from throwing; the screen then offers the system
 * browser instead of crashing.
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

const WebView = loadWebView();
const ORIGIN_WHITELIST = tiktokOriginWhitelist();

export default function ExperimentalTikTokChatsScreen() {
  useThemeVersion();
  const router = useRouter();
  const { t } = useI18n();
  const webRef = useRef<WebViewHandle | null>(null);
  const [browserKey, setBrowserKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [httpError, setHttpError] = useState<string | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(app)/settings");
  };

  const openInBrowser = () => {
    void Linking.openURL(TIKTOK_WEB_INBOX_URL).catch(() => undefined);
  };

  const reload = () => {
    setError(null);
    setHttpError(null);
    setLoading(true);
    const web = webRef.current;
    if (!error && web?.reload) {
      try {
        web.reload();
        return;
      } catch {
        // Fall through to a fresh WebView below.
      }
    }
    setCanGoBack(false);
    setBrowserKey((key) => key + 1);
  };

  // Android hardware back walks TikTok's own page history first, then lets
  // the navigation stack pop the screen.
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (error || !canGoBack) return false;
        const web = webRef.current;
        if (!web?.goBack) return false;
        try {
          web.goBack();
          return true;
        } catch {
          return false;
        }
      },
    );
    return () => subscription.remove();
  }, [canGoBack, error]);

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton icon="back" label={t("common.back")} onPress={goBack} />
        <View style={styles.headerCopy}>
          <AppText variant="section" numberOfLines={1}>
            {t(K.title)}
          </AppText>
          <AppText variant="micro" color={colors.moss} numberOfLines={1}>
            {t(K.lede)}
          </AppText>
        </View>
        {WebView ? (
          <IconButton
            icon="retry"
            label={t(K.reload)}
            onPress={reload}
          />
        ) : null}
      </View>
      <Rule />

      <View style={styles.banner}>
        <Notice
          tone="warn"
          action={
            <TextButton onPress={openInBrowser}>
              {t(K.openInBrowser)}
            </TextButton>
          }
        >
          {t(K.banner)}
        </Notice>
      </View>

      {httpError ? (
        <View style={styles.httpError}>
          <Notice
            tone="danger"
            action={
              <TextButton onPress={reload}>{t(K.reload)}</TextButton>
            }
          >
            {httpError}
          </Notice>
        </View>
      ) : null}

      {WebView ? (
        <View style={styles.webWrap}>
          <WebView
            key={`tiktok-inbox-${browserKey}`}
            ref={webRef}
            style={styles.web}
            source={{ uri: TIKTOK_WEB_INBOX_URL }}
            originWhitelist={ORIGIN_WHITELIST}
            onShouldStartLoadWithRequest={(request) => {
              const decision = classifyTikTokNavigation(request?.url ?? "");
              if (request?.isTopFrame === false) {
                // Subframes (player, login widgets) may only load TikTok's
                // own allowlisted pages. External https iframes would load
                // with third-party cookies, so refuse them instead of opening
                // them in the system browser.
                return decision.kind === "allow";
              }
              if (decision.kind === "allow") return true;
              if (decision.kind === "external") {
                const external = tiktokExternalUrl(decision.url);
                const scheme = external
                  ?.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]
                  ?.toLowerCase();
                if (
                  external &&
                  (scheme === "http" ||
                    scheme === "https" ||
                    scheme === "mailto" ||
                    scheme === "tel")
                ) {
                  void Linking.openURL(external).catch(() => undefined);
                }
              }
              return false;
            }}
            onLoadStart={() => {
              setLoading(true);
              setError(null);
              setHttpError(null);
            }}
            onLoadEnd={() => setLoading(false)}
            onNavigationStateChange={(state) => {
              setCanGoBack(Boolean(state.canGoBack));
            }}
            onError={() => {
              setLoading(false);
              setError(t(K.loadFailed));
            }}
            onHttpError={(event) => {
              setLoading(false);
              const status = event?.nativeEvent?.statusCode;
              if (typeof status === "number" && status >= 400) {
                setHttpError(t(K.httpError, { status }));
              }
            }}
            onRenderProcessGone={() => {
              setLoading(false);
              setError(t(K.stopped));
            }}
            onContentProcessDidTerminate={() => {
              setLoading(false);
              setError(t(K.stopped));
            }}
            javaScriptEnabled
            domStorageEnabled
            cacheEnabled
            // Not incognito: the WebView keeps its own persistent cookie
            // store, so a TikTok login survives app restarts. Cookies stay
            // in this WebView's store (shared with the system cookie jar on
            // iOS, and third-party cookies enabled on Android for login).
            incognito={false}
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            allowsBackForwardNavigationGestures
            setSupportMultipleWindows={false}
            javaScriptCanOpenWindowsAutomatically={false}
            allowFileAccess={false}
            allowFileAccessFromFileURLs={false}
            allowUniversalAccessFromFileURLs={false}
            mixedContentMode="never"
            accessibilityLabel={t(K.title)}
          />
          {loading && !error ? (
            <View style={styles.loadingOverlay} pointerEvents="none">
              <View style={styles.loadingPill}>
                <ActivityIndicator size="small" color={colors.moss} />
                <AppText variant="meta" color={colors.moss}>
                  {t(K.loading)}
                </AppText>
              </View>
            </View>
          ) : null}
          {error ? (
            <View style={styles.errorOverlay}>
              <EmptyState
                title={t(K.title)}
                body={error}
                action={
                  <View style={styles.errorActions}>
                    <Button onPress={reload}>{t(K.reload)}</Button>
                    <Button variant="outline" onPress={openInBrowser}>
                      {t(K.openInBrowser)}
                    </Button>
                  </View>
                }
              />
            </View>
          ) : null}
        </View>
      ) : (
        <View style={styles.unavailable}>
          <EmptyState
            title={t(K.title)}
            body={t(K.unavailable)}
            action={
              <Button onPress={openInBrowser}>{t(K.openInBrowser)}</Button>
            }
          />
        </View>
      )}
    </Screen>
  );
}

const styles = createStyles(() => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    minHeight: 54,
  },
  headerCopy: { gap: 1, flex: 1 },
  banner: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.sm,
  },
  httpError: {
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  webWrap: {
    flex: 1,
    marginTop: space.xs,
    backgroundColor: colors.paper,
    overflow: "hidden",
  },
  web: { flex: 1, backgroundColor: colors.paper },
  loadingOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
    backgroundColor: colors.paper,
  },
  errorOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.paper,
    justifyContent: "center",
  },
  errorActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  unavailable: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 4,
  },
}));
