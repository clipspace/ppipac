import { useEffect, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";

import type { BetaMessage } from "@/lib/types";
import { formatFullTimestamp } from "@/lib/format";
import { messageSnippet } from "@/lib/format";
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
  sending,
  error,
  onClose,
  onSend,
}: ThreadSheetProps) {
  const [text, setText] = useState("");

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
            <AppText variant="section">Thread</AppText>
            <AppText variant="micro">
              {replies.length} {replies.length === 1 ? "reply" : "replies"} ·{" "}
              {chatTitle}
            </AppText>
          </View>
          <TextButton onPress={onClose} color={colors.moss}>
            Close
          </TextButton>
        </View>
        <Rule />

        <View style={styles.root}>
          <AppText variant="micro" color={colors.ink} style={styles.author}>
            {root.direction === "outgoing" ? "You" : chatTitle} ·{" "}
            {formatFullTimestamp(root.timestamp)}
          </AppText>
          <AppText variant="reading" style={styles.rootText}>
            {messageSnippet(root)}
          </AppText>
          {root.text ? null : (
            <AppText variant="micro">
              This thread starts from a media or poll message. Open it in the
              conversation for full context.
            </AppText>
          )}
        </View>

        <Rule />

        {replies.length === 0 ? (
          <AppText variant="meta">
            No replies are loaded yet. Thread history is read from the server's
            message list filtered by thread id; replies sent here still go to the
            source.
          </AppText>
        ) : (
          replies.map((reply) => (
            <View key={reply.id} style={styles.reply}>
              <AppText variant="micro" color={colors.ink} style={styles.author}>
                {reply.direction === "outgoing" ? "You" : chatTitle} ·{" "}
                {formatFullTimestamp(reply.timestamp)}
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
            placeholder="Reply in thread"
            placeholderTextColor={colors.moss}
            accessibilityLabel="Thread reply text"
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
            accessibilityLabel="Send thread reply"
          >
            Reply
          </Button>
        </View>
        <AppText variant="micro" color={colors.moss}>
          Threads are available on Discord, Slack and Matrix. Reply history loads
          from the server when a thread exists.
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
