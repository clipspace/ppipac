import { useEffect, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";

import type { BetaMessage } from "@/lib/types";
import { formatFullTimestamp } from "@/lib/format";
import { messageSnippet } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { senderLabel } from "@/lib/sender-label";
import { colors, fonts, layout } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Button, TextButton } from "./ui/button";
import { Notice } from "./ui/notice";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

interface ThreadSheetProps {
  open: boolean;
  root: BetaMessage | null;
  replies: BetaMessage[];
  chatTitle: string;
  direct?: boolean;
  /** Participant/contact lookup for resolved reply authors. */
  names?: ReadonlyMap<string, string>;
  phones?: ReadonlyMap<string, string>;
  sending: boolean;
  error: string | null;
  onClose: () => void;
  onSend: (text: string) => void;
}

export function ThreadSheet({
  open,
  root,
  replies,
  chatTitle,
  direct = false,
  names,
  phones,
  sending,
  error,
  onClose,
  onSend,
}: ThreadSheetProps) {
  const { t } = useI18n();
  const [text, setText] = useState("");

  const authorOf = (message: BetaMessage) =>
    senderLabel(message, {
      chatTitle,
      direct,
      names,
      phones,
    });

  useEffect(() => {
    if (open) setText("");
  }, [open, root?.id]);

  if (!root) return null;

  function submit() {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    onSend(trimmed);
    setText("");
  }

  return (
    <Sheet visible={open} onClose={onClose} maxHeightRatio={0.9}>
      <View style={styles.content}>
        <View style={styles.header}>
          <View style={styles.headerBody}>
            <AppText variant="section">{t("thread.title")}</AppText>
            <AppText variant="micro">
              {replies.length === 1
                ? t("thread.replyCountOne", {
                    count: replies.length,
                    chatTitle,
                  })
                : t("thread.replyCountOther", {
                    count: replies.length,
                    chatTitle,
                  })}
            </AppText>
          </View>
          <TextButton onPress={onClose} color={colors.moss}>
            {t("common.close")}
          </TextButton>
        </View>
        <Rule />

        <View style={styles.root}>
          <AppText variant="micro" color={colors.ink} style={styles.author}>
            {authorOf(root)} · {formatFullTimestamp(root.timestamp)}
          </AppText>
          <AppText variant="reading" style={styles.rootText}>
            {messageSnippet(root)}
          </AppText>
          {root.text ? null : (
            <AppText variant="micro">{t("thread.mediaRootNote")}</AppText>
          )}
        </View>

        <Rule />

        {replies.length === 0 ? (
          <AppText variant="meta">{t("thread.emptyNote")}</AppText>
        ) : (
          replies.map((reply) => (
            <View key={reply.id} style={styles.reply}>
              <AppText variant="micro" color={colors.ink} style={styles.author}>
                {authorOf(reply)} · {formatFullTimestamp(reply.timestamp)}
              </AppText>
              <AppText variant="reading" style={styles.replyText}>
                {messageSnippet(reply)}
              </AppText>
            </View>
          ))
        )}

        {error ? <Notice tone="danger">{error}</Notice> : null}

        <Rule />
        <View style={styles.inputRow}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={t("thread.replyPlaceholder")}
            placeholderTextColor={colors.moss}
            accessibilityLabel={t("thread.replyInputA11y")}
            multiline
            maxLength={8000}
            selectionColor={colors.signal}
            style={styles.input}
          />
          <Button
            size="sm"
            variant="solid"
            onPress={submit}
            loading={sending}
            disabled={text.trim().length === 0}
            accessibilityLabel={t("thread.sendReplyA11y")}
          >
            {t("chat.action.reply")}
          </Button>
        </View>
        <AppText variant="micro" color={colors.moss}>
          {t("thread.footerNote")}
        </AppText>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 14 },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    paddingTop: 4,
  },
  headerBody: { flex: 1, gap: 2 },
  root: { gap: 4 },
  rootText: { fontSize: 16, lineHeight: 24 },
  author: { fontFamily: fonts.uiMedium },
  reply: {
    gap: 3,
    paddingLeft: 10,
    borderLeftWidth: 2,
    borderLeftColor: colors.rule,
  },
  replyText: { fontSize: 15, lineHeight: 23 },
  inputRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
  },
  input: {
    flex: 1,
    minHeight: layout.composerMinHeight,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: colors.edge,
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 9,
    color: colors.ink,
    fontFamily: fonts.ui,
    fontSize: 15,
    lineHeight: 21,
  },
});
