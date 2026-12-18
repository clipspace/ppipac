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
  NO_MAIL_APP_MESSAGE,
} from "@/lib/feedback-mailto";
import { colors, radius } from "@/lib/theme";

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
      setError(NO_MAIL_APP_MESSAGE);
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
      setError(`Could not copy the message — write to ${FEEDBACK_EMAIL}.`);
    }
  }

  return (
    <View style={styles.body}>
      <RowList>
        <SettingsRow
          label="Send feedback"
          subtitle={`Email ${FEEDBACK_EMAIL}`}
          onPress={() => setSheetOpen(true)}
        />
      </RowList>
      <AppText variant="meta">
        Opens your mail app with a prefilled message. Nothing is sent until you
        send it there.
      </AppText>

      <Sheet visible={sheetOpen} onClose={closeSheet}>
        <View style={styles.sheetBody}>
          <AppText variant="section">Send feedback</AppText>
          <AppText variant="meta">
            Tell the author what broke, what you miss, or what would make
            ppipac better.
          </AppText>

          <Field
            label="Your message"
            value={message}
            onChangeText={(next) => {
              setMessage(next);
              setError(null);
              setCopied(false);
            }}
            placeholder="Bug, idea, anything…"
            multiline
            textAlignVertical="top"
            style={styles.messageInput}
          />

          <View style={styles.context}>
            <AppText variant="micro" color={colors.moss}>
              Included with your message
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
            Open mail app
          </Button>
          <Button
            variant="outline"
            disabled={!ready}
            onPress={() => void copyMessage()}
          >
            Copy message
          </Button>
          {copied ? (
            <AppText
              variant="micro"
              color={colors.success}
              accessibilityLiveRegion="polite"
            >
              Copied — paste it into an email to {FEEDBACK_EMAIL}.
            </AppText>
          ) : ready ? null : (
            <AppText variant="micro" color={colors.moss}>
              Write a message to send or copy it.
            </AppText>
          )}
          <TextButton color={colors.moss} onPress={closeSheet}>
            Cancel
          </TextButton>
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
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
});
