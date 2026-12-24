import { useEffect, useState } from "react";
import { Linking, Platform, StyleSheet, View } from "react-native";
import * as Clipboard from "expo-clipboard";

import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { Sheet } from "@/components/ui/sheet";
import { currentAppVersion, currentBuildNumber } from "@/lib/app-update";
import {
  buildFeedbackMailto,
  FEEDBACK_EMAIL,
  feedbackClipboardText,
  feedbackContextLine,
  feedbackPlatformLabel,
  isFeedbackMessageReady,
} from "@/lib/feedback-mailto";
import { useI18n } from "@/lib/i18n";
import { createStyles, useThemeVersion, colors, radius } from "@/lib/theme";

function currentPlatformLabel(): string {
  if (Platform.OS === "android") {
    const release = (Platform.constants as { Release?: string }).Release;
    return feedbackPlatformLabel({
      os: Platform.OS,
      version: Platform.Version,
      release,
    });
  }
  return feedbackPlatformLabel({
    os: Platform.OS,
    version: Platform.OS === "ios" ? Platform.Version : undefined,
  });
}

/**
 * Open the prefilled mailto URI. On Android 11+ package visibility can make
 * `canOpenURL("mailto:…")` answer false even when Gmail is installed (the
 * manifest has no mailto `<queries>` entry), so a false/rejected check still
 * falls through to `openURL`, which rejects when nothing can handle the URI.
 */
async function openFeedbackMailto(url: string): Promise<boolean> {
  try {
    if (await Linking.canOpenURL(url)) {
      await Linking.openURL(url);
      return true;
    }
  } catch {
    // Fall through and let openURL be the honest test.
  }
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

export function FeedbackSection() {
  useThemeVersion();
  const { t } = useI18n();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const input = {
    message,
    version: currentAppVersion(),
    build: currentBuildNumber(),
    platform: currentPlatformLabel(),
  };
  const ready = isFeedbackMessageReady(message);
  const context = feedbackContextLine(input);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(timer);
  }, [copied]);

  function closeSheet() {
    setError(null);
    setCopied(false);
    setSheetOpen(false);
  }

  async function openMail() {
    if (!ready) return;
    setError(null);
    setCopied(false);
    const url = buildFeedbackMailto(input);
    if (!url) return;
    const opened = await openFeedbackMailto(url);
    if (!opened) {
      setError(t("settings.feedback.noMailApp", { email: FEEDBACK_EMAIL }));
      return;
    }
    setMessage("");
    closeSheet();
  }

  async function copyMessage() {
    if (!ready) return;
    setError(null);
    try {
      await Clipboard.setStringAsync(feedbackClipboardText(input));
      setCopied(true);
    } catch {
      setCopied(false);
      setError(t("settings.feedback.copyFailed", { email: FEEDBACK_EMAIL }));
    }
  }

  return (
    <View style={styles.body}>
      <RowList>
        <SettingsRow
          label={t("settings.feedback.send")}
          subtitle={t("settings.feedback.email", { email: FEEDBACK_EMAIL })}
          onPress={() => setSheetOpen(true)}
        />
      </RowList>
      <AppText variant="meta">{t("settings.feedback.note")}</AppText>

      <Sheet visible={sheetOpen} onClose={closeSheet}>
        <View style={styles.sheetBody}>
          <AppText variant="section">{t("settings.feedback.send")}</AppText>
          <AppText variant="meta">
            {t("settings.feedback.sheetBody")}
          </AppText>

          <Field
            label={t("settings.feedback.yourMessage")}
            value={message}
            onChangeText={(next) => {
              setMessage(next);
              setError(null);
              setCopied(false);
            }}
            placeholder={t("settings.feedback.placeholder")}
            multiline
            textAlignVertical="top"
            style={styles.messageInput}
          />

          <View style={styles.context}>
            <AppText variant="micro" color={colors.moss}>
              {t("settings.feedback.included")}
            </AppText>
            <AppText variant="micro" color={colors.moss} selectable>
              {context}
            </AppText>
          </View>

          {error ? (
            <View accessibilityLiveRegion="polite">
              <Notice tone="danger">{error}</Notice>
            </View>
          ) : null}

          <Button
            variant="signal"
            disabled={!ready}
            onPress={() => void openMail()}
          >
            {t("settings.feedback.openMail")}
          </Button>
          <Button
            variant="outline"
            disabled={!ready}
            onPress={() => void copyMessage()}
          >
            {t("settings.feedback.copyMessage")}
          </Button>
          {copied ? (
            <AppText
              variant="micro"
              color={colors.success}
              accessibilityLiveRegion="polite"
            >
              {t("settings.feedback.copied", { email: FEEDBACK_EMAIL })}
            </AppText>
          ) : ready ? null : (
            <AppText variant="micro" color={colors.moss}>
              {t("settings.feedback.writeFirst")}
            </AppText>
          )}
          <TextButton color={colors.moss} onPress={closeSheet}>
            {t("common.cancel")}
          </TextButton>
        </View>
      </Sheet>
    </View>
  );
}

const styles = createStyles(() => ({
  body: { gap: 7 },
  sheetBody: { gap: 14 },
  messageInput: { minHeight: 120, textAlignVertical: "top" },
  context: {
    gap: 2,
    padding: 10,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.raised,
  },
}));
