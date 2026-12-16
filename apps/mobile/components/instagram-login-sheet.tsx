import { useEffect, useState, type ComponentType } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  StyleSheet,
  View,
} from "react-native";
import type { Cookies } from "@react-native-cookies/cookies";
import { requireOptionalNativeModule } from "expo";
import { SafeAreaView } from "react-native-safe-area-context";
import type { WebViewProps } from "react-native-webview";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import {
  INSTAGRAM_NOT_SIGNED_IN,
  INSTAGRAM_WEB_ORIGIN,
  instagramHostAllowed,
  instagramOriginWhitelist,
  readInstagramSession,
  type InstagramWebSession,
} from "@/lib/instagram-session";
import { colors } from "@/lib/theme";

type WebViewComponent = ComponentType<WebViewProps>;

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

/** False on the web and on every APK that predates the browser or its cookies. */
export const instagramBrowserAvailable =
  WebView !== null && CookieManager !== null;

/**
 * Drop what the browser kept. The cookie store is the part that matters: it
 * holds the session, so it is cleared when the sheet closes, after both a
 * success and a cancel. It is the WebView's own store on both platforms, not a
 * copy shared with another browser.
 */
function clearBrowserData() {
  if (!CookieManager) return;
  void CookieManager.clearAll(true)
    .catch(() => {})
    .then(() => CookieManager?.flush?.().catch(() => {}));
}

/**
 * Instagram's own sign-in page in the app's browser.
 *
 * The page is the real Instagram site: the person types their password there,
 * solves Instagram's captcha or challenge if it asks, and ppipac only reads
 * the resulting cookies. No password field of ours exists, navigation stays on
 * Instagram hosts, and the WebView shares no cookies with the rest of the app.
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

  // Each opening starts clean; each closing drops the cookies the browser set.
  // The session handed to `onDone` lives only in memory and in one request.
  useEffect(() => {
    if (!visible) return;
    setError(null);
    setLoading(true);
    return () => clearBrowserData();
  }, [visible]);

  function cancel() {
    clearBrowserData();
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
      const result = readInstagramSession(cookies);
      if (!result.ok) {
        setError(INSTAGRAM_NOT_SIGNED_IN);
        return;
      }
      clearBrowserData();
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

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={cancel}
    >
      <SafeAreaView edges={["top", "bottom"]} style={styles.safe}>
        <View style={styles.header}>
          <AppText variant="section">Sign in to Instagram</AppText>
          <IconButton icon="close" label="Close" onPress={cancel} />
        </View>
        <AppText variant="micro" style={styles.hint}>
          Instagram's own page opens here. If it shows a captcha or a security
          check, solve it in the page. ppipac never sees your password.
        </AppText>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {!Browser ? (
          <Notice tone="warn">
            This app build cannot open Instagram's sign-in yet. Update the app.
          </Notice>
        ) : (
          <View style={styles.webWrap}>
            <Browser
              style={styles.web}
              source={{ uri: INSTAGRAM_WEB_ORIGIN }}
              originWhitelist={ORIGIN_WHITELIST}
              onShouldStartLoadWithRequest={(request) =>
                instagramHostAllowed(request.url)
              }
              onLoadStart={() => setLoading(true)}
              onLoadEnd={() => setLoading(false)}
              onError={() => {
                setLoading(false);
                setError(
                  "The Instagram page could not load. Check the connection and try again.",
                );
              }}
              onHttpError={() => {
                setLoading(false);
              }}
              javaScriptEnabled
              domStorageEnabled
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
        <Button
          variant="signal"
          onPress={() => void finish()}
          loading={reading}
          disabled={!Browser}
        >
          <AppText variant="button" color={colors.accentInk}>
            Done - I'm signed in
          </AppText>
        </Button>
        <TextButton onPress={cancel} color={colors.moss}>
          Cancel
        </TextButton>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.paper,
    paddingHorizontal: 20,
    gap: 12,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  hint: { marginBottom: 4 },
  webWrap: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: colors.paper,
  },
  web: { flex: 1, backgroundColor: colors.paper },
  spinner: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
});
