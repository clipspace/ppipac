import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import type { BetaMessage, Capabilities } from "@/lib/types";
import { supports } from "@/lib/beta";

import { colors, fonts } from "@/lib/theme";
import { tapLight } from "@/lib/haptics";
import { messageSnippet } from "@/lib/format";
import { isOfflineNotice } from "@/lib/offline";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Icon, type IconName } from "./ui/icons";
import { Notice } from "./ui/notice";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

const QUICK_REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "🙏"];

function ActionRow({
  icon,
  label,
  danger,
  onPress,
}: {
  icon: IconName;
  label: string;
  danger?: boolean;
  onPress: () => void;
}) {
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={({ pressed }) => [
          styles.action,
          pressed ? { backgroundColor: colors.wash } : null,
        ]}
      >
        <Icon name={icon} size={19} color={danger ? colors.danger : colors.ink} />
        <AppText variant="body" color={danger ? colors.danger : colors.ink}>
          {label}
        </AppText>
      </Pressable>
      <Rule />
    </View>
  );
}

export function MessageActionsSheet({
  message,
  capabilities,
  onClose,
  onReply,
  onEdit,
  onDelete,
  onReveal,
  onThread,
  onReact,
  onStar,
  onRemind,
}: {
  message: BetaMessage | null;
  capabilities: Capabilities;
  onClose: () => void;
  onReply: (message: BetaMessage) => void;
  onEdit: (message: BetaMessage) => void;
  onDelete: (message: BetaMessage, forEveryone: boolean) => Promise<void>;
  onReveal: (message: BetaMessage) => Promise<void>;
  onThread?: (message: BetaMessage) => void;
  onReact?: (message: BetaMessage, emoji: string) => Promise<void>;
  onStar?: (message: BetaMessage, starred: boolean) => Promise<void>;
  /** Opens the time picker; the caller owns reminder creation. */
  onRemind?: (message: BetaMessage) => void;
}) {
  const lastMessage = useRef<BetaMessage | null>(null);
  if (message) lastMessage.current = message;
  const active = message ?? lastMessage.current;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customEmoji, setCustomEmoji] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);

  // A different message should not inherit the previous sheet state.
  useEffect(() => {
    setCustomOpen(false);
    setCustomEmoji("");
    setMoreOpen(false);
  }, [message?.id]);

  if (!active) return null;

  const canReply = supports(capabilities, "replies");
  const canEdit =
    supports(capabilities, "edits") &&
    active.direction === "outgoing" &&
    active.kind === "text" &&
    Boolean(active.text) &&
    !active.deleted;
  const canReveal = active.deleted && !active.text && !active.media;
  const canDelete = supports(capabilities, "deletes") && !active.deleted;
  const canReact = supports(capabilities, "reactions") && Boolean(onReact) && !active.deleted;
  const canThread = supports(capabilities, "threads") && Boolean(onThread) && Boolean(active.thread_id);
  const canMore =
    canThread || canEdit || canReveal || (Boolean(onRemind) && !active.deleted);

  async function copy() {
    if (active?.text) {
      await Clipboard.setStringAsync(active.text);
      tapLight();
    }
    onClose();
  }

  function askDelete(forEveryone: boolean) {
    if (!active) return;
    const target = active;
    Alert.alert(
      forEveryone ? "Delete for everyone?" : "Delete for me?",
      forEveryone
        ? "It disappears for other people too. A copy stays encrypted on your server."
        : "It is hidden from your view here. A copy stays encrypted on your server.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: forEveryone ? "Delete for everyone" : "Delete for me",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setBusy(true);
              setError(null);
              try {
                await onDelete(target, forEveryone);
                onClose();
              } catch (cause) {
                setError(
                  cause instanceof Error ? cause.message : "The message was not deleted.",
                );
              } finally {
                setBusy(false);
              }
            })();
          },
        },
      ],
    );
  }

  async function reveal() {
    if (!active) return;
    setBusy(true);
    setError(null);
    try {
      await onReveal(active);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The message could not be revealed.");
    } finally {
      setBusy(false);
    }
  }

  async function star() {
    if (!active || !onStar) return;
    setBusy(true);
    setError(null);
    try {
      await onStar(active, !active.starred);
      tapLight();
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "The message was not saved.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function react(emoji: string) {
    if (!active || !onReact) return;
    setBusy(true);
    setError(null);
    try {
      await onReact(active, emoji);
      tapLight();
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "The reaction was not sent.",
      );
    } finally {
      setBusy(false);
    }
  }

  function sendCustom() {
    const emoji = customEmoji.trim();
    if (!emoji || busy) return;
    setCustomEmoji("");
    setCustomOpen(false);
    void react(emoji);
  }

  return (
    <Sheet visible={Boolean(message)} onClose={onClose}>
      <View style={styles.content}>
        <View style={styles.header}>
          <AppText variant="micro" numberOfLines={2}>
            {active.deleted ? "Deleted message" : messageSnippet(active)}
          </AppText>
        </View>
        <Rule />

        {canReact ? (
          <>
            <View style={styles.reactionRow} accessibilityLabel="Quick reactions">
              {QUICK_REACTIONS.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => void react(emoji)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={`React with ${emoji}`}
                  style={({ pressed }) => [
                    styles.reactionButton,
                    pressed ? { backgroundColor: colors.wash } : null,
                  ]}
                >
                  <AppText style={styles.reactionEmoji}>{emoji}</AppText>
                </Pressable>
              ))}
              <Pressable
                onPress={() => setCustomOpen((open) => !open)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={
                  customOpen ? "Close the emoji input" : "Choose another emoji"
                }
                style={({ pressed }) => [
                  styles.reactionButton,
                  pressed ? { backgroundColor: colors.wash } : null,
                ]}
              >
                <AppText style={styles.reactionEmoji}>
                  {customOpen ? "×" : "＋"}
                </AppText>
              </Pressable>
            </View>
            {customOpen ? (
              <View style={styles.customRow}>
                <TextInput
                  value={customEmoji}
                  onChangeText={setCustomEmoji}
                  placeholder="Type or paste any emoji"
                  placeholderTextColor={colors.moss}
                  autoFocus
                  maxLength={24}
                  autoCorrect={false}
                  returnKeyType="send"
                  onSubmitEditing={sendCustom}
                  selectionColor={colors.signal}
                  accessibilityLabel="Custom emoji"
                  style={styles.customInput}
                />
                <TextButton
                  onPress={sendCustom}
                  disabled={!customEmoji.trim() || busy}
                  color={colors.signal}
                >
                  React
                </TextButton>
              </View>
            ) : null}
          </>
        ) : null}

        {canReply ? (
          <ActionRow
            icon="reply"
            label="Reply"
            onPress={() => {
              onReply(active);
              onClose();
            }}
          />
        ) : null}

        {active.text ? (
          <ActionRow icon="copy" label="Copy" onPress={() => void copy()} />
        ) : null}

        {onStar ? (
          <ActionRow
            icon="star"
            label={active.starred ? "Saved" : "Save"}
            onPress={() => void star()}
          />
        ) : null}

        {canMore ? (
          <ActionRow
            icon="more"
            label={moreOpen ? "Less" : "More"}
            onPress={() => setMoreOpen((open) => !open)}
          />
        ) : null}

        {moreOpen ? (
          <>
            {canThread ? (
              <ActionRow
                icon="thread"
                label="Thread"
                onPress={() => {
                  onThread?.(active);
                  onClose();
                }}
              />
            ) : null}
            {canEdit ? (
              <ActionRow
                icon="edit"
                label="Edit"
                onPress={() => {
                  onEdit(active);
                  onClose();
                }}
              />
            ) : null}
            {onRemind && !active.deleted ? (
              <ActionRow
                icon="bell"
                label="Remind"
                onPress={() => {
                  onRemind(active);
                  onClose();
                }}
              />
            ) : null}
            {canReveal ? (
              <ActionRow
                icon="eye"
                label={busy ? "Revealing…" : "Reveal"}
                onPress={() => void reveal()}
              />
            ) : null}
          </>
        ) : null}

        {canDelete ? (
          <>
            <ActionRow
              icon="trash"
              label="Delete for me"
              onPress={() => askDelete(false)}
            />
            {active.direction === "outgoing" ? (
              <ActionRow
                icon="trash"
                label="Delete for everyone"
                danger
                onPress={() => askDelete(true)}
              />
            ) : null}
          </>
        ) : null}

        {error ? (
          <View style={{ paddingTop: 10 }}>
            <Notice tone={isOfflineNotice(error) ? "offline" : "danger"}>{error}</Notice>
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 0 },
  header: { paddingBottom: 10, paddingTop: 2 },
  reactionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 6,
  },
  reactionButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 2,
  },
  reactionEmoji: { fontSize: 21, lineHeight: 28 },
  customRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingBottom: 10,
  },
  customInput: {
    flex: 1,
    color: colors.ink,
    fontFamily: fonts.ui,
    fontSize: 20,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.edge,
  },
  action: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 54,
    paddingVertical: 8,
  },
  actionBody: { flex: 1, gap: 2 },
});
