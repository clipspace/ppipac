import { useEffect, useMemo, useState, type ComponentType } from "react";
import { Modal, Platform, StyleSheet, View } from "react-native";
import { requireOptionalNativeModule } from "expo";
import { SafeAreaView } from "react-native-safe-area-context";
import type { WebViewMessageEvent, WebViewProps } from "react-native-webview";

import { AppText } from "@/components/ui/app-text";
import { IconButton, TextButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import {
  captchaHostAllowed,
  captchaHtml,
  captchaWidgetSupported,
  parseCaptchaMessage,
} from "@/lib/captcha";
import { useI18n } from "@/lib/i18n";
import { radius, createStyles, useThemeVersion, colors } from "@/lib/theme";
import type { AccountLoginCaptcha } from "@/lib/types";

type WebViewComponent = ComponentType<WebViewProps>;

/**
 * The WebView is a native module and the JS ships over OTA independently of
 * the APK, so an older build has no `RNCWebViewModule`. Asking for the module
 * first keeps the require from throwing; the screen then explains the fallback
 * instead of crashing the accounts page.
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

/** False on the web and on every APK that predates the captcha browser. */
export const captchaAvailable = WebView !== null;

/**
 * The captcha Discord asks for, in the app's own browser.
 *
 * The page is self-contained HTML rendered by hCaptcha: it has no address bar,
 * no password field and no shared cookies with the app. Navigation is limited
 * to hCaptcha and the Discord/Instagram hosts, and only the solved token is
 * posted back. `challenge` null keeps the sheet closed.
 */
export function CaptchaSheet({
  challenge,
  busy = false,
  onToken,
  onCancel,
}: {
  challenge: AccountLoginCaptcha | null;
  /** The token is on its way to the server; block duplicate answers. */
  busy?: boolean;
  onToken: (token: string) => void;
  onCancel: () => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const html = useMemo(
    () => (challenge ? captchaHtml(challenge) : ""),
    [challenge],
  );
  const supported = captchaWidgetSupported(challenge);
  const working = busy || submitted;

  // A new challenge (or a closed sheet) starts clean; an old error must not
  // sit above the next widget.
  useEffect(() => {
    setError(null);
    setSubmitted(false);
  }, [challenge]);

  function handleMessage(event: WebViewMessageEvent) {
    if (working) return;
    const message = parseCaptchaMessage(event.nativeEvent.data);
    if (!message) return;
    if (message.kind === "token") {
      setError(null);
      setSubmitted(true);
      onToken(message.token);
      return;
    }
    setError(message.message);
  }

  return (
    <Modal
      visible={challenge !== null}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onCancel}
    >
      <SafeAreaView edges={["top", "bottom"]} style={styles.safe}>
        <View style={styles.header}>
          <AppText variant="section">{t("captcha.title")}</AppText>
          <IconButton
            icon="close"
            label={t("common.close")}
            onPress={onCancel}
            disabled={working}
          />
        </View>
        <AppText variant="micro" style={styles.hint}>
          {t("captcha.hint")}
        </AppText>
        {working ? (
          <Notice tone="offline">{t("captcha.checking")}</Notice>
        ) : error ? (
          <Notice tone="danger">{error}</Notice>
        ) : null}
        {!supported ? (
          <Notice tone="warn">
            {t("captcha.unsupported")}
          </Notice>
        ) : WebView ? (
          <View style={styles.webWrap}>
            <WebView
              key={`${challenge?.sitekey ?? ""}:${challenge?.rqdata ?? ""}`}
              style={styles.web}
              originWhitelist={["https://*"]}
              source={{ html, baseUrl: "https://discord.com" }}
              onMessage={handleMessage}
              pointerEvents={working ? "none" : "auto"}
              onShouldStartLoadWithRequest={(request) =>
                captchaHostAllowed(request.url)
              }
              onError={() =>
                setError(
                  t("captcha.loadFailed"),
                )
              }
              javaScriptEnabled
              domStorageEnabled
              // The widget gets its own sandbox: no cookies shared with the
              // app, no file access, no mixed content, no pop-up windows.
              sharedCookiesEnabled={false}
              thirdPartyCookiesEnabled={false}
              setSupportMultipleWindows={false}
              javaScriptCanOpenWindowsAutomatically={false}
              allowFileAccess={false}
              mixedContentMode="never"
            />
          </View>
        ) : (
          <Notice tone="warn">
            {t("captcha.unsupportedBuild")}
          </Notice>
        )}
        <TextButton
          onPress={onCancel}
          disabled={working}
          color={colors.moss}
        >
          {t("common.cancel")}
        </TextButton>
      </SafeAreaView>
    </Modal>
  );
}

const styles = createStyles(() => ({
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
    borderRadius: radius.medium,
    overflow: "hidden",
    backgroundColor: colors.paper,
  },
  web: { flex: 1, backgroundColor: colors.paper },
}));
