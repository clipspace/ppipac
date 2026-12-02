import { useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import type { Message } from "@ppipac/contracts";

import { colors } from "@/lib/theme";
import { tapLight } from "@/lib/haptics";
import { messageSnippet } from "@/lib/format";
import { AppText } from "./ui/app-text";
import { Icon, type IconName } from "./ui/icons";
import { Notice } from "./ui/notice";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

function ActionRow({
  icon,
  label,
  hint,
  danger,
  onPress,
}: {
  icon: IconName;
  label: string;
  hint?: string;
  danger?: boolean;
  onPress: () => void;
}) {
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={hint ? `${label}. ${hint}` : label}
        onPress={onPress}
        style={({ pressed }) => [
          styles.action,
          pressed ? { backgroundColor: colors.wash } : null,
        ]}
      >
        <Icon name={icon} size={19} color={danger ? colors.danger : colors.ink} />
        <View style={styles.actionBody}>
          <AppText variant="body" color={danger ? colors.danger : colors.ink}>
            {label}
          </AppText>
          {hint ? <AppText variant="micro">{hint}</AppText> : null}
        </View>
      </Pressable>
      <Rule />
    </View>
  );
}

export function MessageActionsSheet({
  message,
  chatTitle,
  onClose,
  onReply,
  onEdit,
  onDelete,
  onReveal,
}: {
  message: Message | null;
  chatTitle: string;
  onClose: () => void;
  onReply: (message: Message) => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message, forEveryone: boolean) => Promise<void>;
  onReveal: (message: Message) => Promise<void>;
}) {
  const lastMessage = useRef<Message | null>(null);
  if (message) lastMessage.current = message;
  const active = message ?? lastMessage.current;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!active) return null;

  const canEdit =
    active.direction === "outgoing" &&
    active.kind === "text" &&
    Boolean(active.text) &&
    !active.deleted;
  const canReveal = active.deleted && !active.text && !active.media;
  const canDelete = !active.deleted;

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

  return (
    <Sheet visible={Boolean(message)} onClose={onClose}>
      <View style={styles.content}>
        <View style={styles.header}>
          <AppText variant="micro" numberOfLines={2}>
            {active.deleted ? "Deleted message" : messageSnippet(active)}
          </AppText>
        </View>
        <Rule />

        <ActionRow
          icon="reply"
          label="Reply"
          onPress={() => {
            onReply(active);
            onClose();
          }}
        />
        {active.text ? (
          <ActionRow icon="copy" label="Copy text" onPress={() => void copy()} />
        ) : null}
        {canEdit ? (
          <ActionRow
            icon="edit"
            label="Edit"
            hint="Only the text changes for everyone."
            onPress={() => {
              onEdit(active);
              onClose();
            }}
          />
        ) : null}
        {canReveal ? (
          <ActionRow
            icon="eye"
            label={busy ? "Revealing…" : "Reveal archived copy"}
            hint="Keeps the archived content in your history."
            onPress={() => void reveal()}
          />
        ) : null}
        {canDelete ? (
          <>
            <ActionRow
              icon="trash"
              label="Delete for me"
              hint="Hidden here; a copy stays on your server."
              onPress={() => askDelete(false)}
            />
            {active.direction === "outgoing" ? (
              <ActionRow
                icon="trash"
                label="Delete for everyone"
                hint="Removes it for other people too."
                danger
                onPress={() => askDelete(true)}
              />
            ) : null}
          </>
        ) : null}

        {error ? (
          <View style={{ paddingTop: 10 }}>
            <Notice tone="danger">{error}</Notice>
          </View>
        ) : null}
        <AppText variant="micro" color={colors.moss}>
          {chatTitle}
        </AppText>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 0 },
  header: { paddingBottom: 10, paddingTop: 2 },
  action: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 54,
    paddingVertical: 8,
  },
  actionBody: { flex: 1, gap: 2 },
});
