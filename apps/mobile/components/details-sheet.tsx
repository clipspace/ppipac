import { useEffect, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import type { Contact } from "@ppipac/contracts";

import type { BetaChat } from "@/lib/types";
import {
  accountForChat,
  accountStatusLabel,
  sourceLabel,
} from "@/lib/beta";
import { formatFullTimestamp, formatPhone } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useCachedData, queryKeys } from "@/lib/query";
import { useCachedAccounts } from "@/lib/use-beta";
import { useRealtime } from "@/lib/realtime";
import { useChatPrefs } from "@/lib/local-prefs";
import { api } from "@/lib/api";
import { colors } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";
import { Rule } from "./ui/rule";
import { TextButton } from "./ui/button";
import { Sheet } from "./ui/sheet";

export function DetailsSheet({
  open,
  chat,
  onClose,
  onMarkRead,
  onExport,
}: {
  open: boolean;
  chat: BetaChat | null;
  onClose: () => void;
  onMarkRead: () => void;
  onExport?: () => void;
}) {
  const auth = useAuth();
  const realtime = useRealtime();
  const router = useRouter();
  const contacts = useCachedData<Contact[]>(queryKeys.contacts) ?? [];
  const { accounts } = useCachedAccounts();
  const account = accountForChat(chat, accounts);
  const { prefs, toggleStar, setPin, setLabels } = useChatPrefs();
  const local = chat ? (prefs[chat.id] ?? {}) : {};
  const pinned = Boolean(local.pinned || chat?.pinned);
  const [labelDraft, setLabelDraft] = useState<string | null>(null);

  useEffect(() => {
    setLabelDraft(null);
  }, [chat?.id, open]);

  const contact = chat
    ? contacts.find(
        (item) =>
          item.name === chat.title ||
          (item.phone_number !== null &&
            chat.title.replace(/[\s()-]/g, "") ===
              item.phone_number.replace(/[\s()-]/g, "")),
      )
    : undefined;

  const source = chat ? sourceLabel(chat.source) : "Conversation";
  const accountStatus = account
    ? accountStatusLabel(account.status)
    : chat?.source === "whatsapp"
      ? (realtime.whatsapp?.state ?? "unknown")
      : "Not linked to an account";
  const storageLabel =
    auth.storageMode === "plain"
      ? "Plain storage"
      : auth.status === "unlocked"
        ? "Encrypted at rest · unlocked"
        : "Encrypted at rest · locked";

  return (
    <Sheet visible={open} onClose={onClose} maxHeightRatio={0.76}>
      <View style={styles.content}>
        <View style={styles.header}>
          <View style={styles.headerBody}>
            <AppText variant="section" numberOfLines={2}>
              {chat?.title ?? "Conversation"}
            </AppText>
            <AppText variant="micro">
              {source}
              {chat ? ` · ${chat.kind}` : ""}
              {account ? ` · ${account.display_name}` : ""}
            </AppText>
          </View>
          <TextButton onPress={onClose} color={colors.moss}>
            Close
          </TextButton>
        </View>
        <Rule />

        <View style={styles.section}>
          <AppText variant="label">Contact</AppText>
          <AppText variant="body">{contact?.name ?? chat?.title ?? "—"}</AppText>
          {contact?.phone_number ? (
            <AppText variant="meta">{formatPhone(contact.phone_number)}</AppText>
          ) : chat?.title.match(/^\+?\d[\d\s()-]{6,}$/) ? (
            <AppText variant="meta">{formatPhone(chat.title)}</AppText>
          ) : (
            <AppText variant="meta">No phone number on this contact.</AppText>
          )}
        </View>

        <Rule />

        <View style={styles.section}>
          <AppText variant="label">Source</AppText>
          <View style={styles.inline}>
            <Icon
              name={account ? "server" : realtime.whatsapp?.state === "connected" ? "wifi" : "wifiOff"}
              size={16}
              color={
                account?.status === "error" ||
                (!account && realtime.whatsapp?.state !== "connected")
                  ? colors.signal
                  : colors.ink
              }
            />
            <AppText variant="body">
              {source}
              {account ? ` · ${account.display_name}` : ""} · {accountStatus}
            </AppText>
          </View>
          {account?.last_error ? (
            <AppText variant="meta" color={colors.danger}>
              {account.last_error}
            </AppText>
          ) : null}
          <TextButton
            onPress={() => {
              onClose();
              router.push("/(app)/accounts");
            }}
            color={colors.moss}
          >
            Manage accounts
          </TextButton>
        </View>

        <Rule />

        <View style={styles.section}>
          <AppText variant="label">Vault</AppText>
          <AppText variant="body">{storageLabel}</AppText>
          {auth.storageMode === "plain" ? (
            <AppText variant="meta">
              Anyone who can read the server files can read these messages.
            </AppText>
          ) : null}
          {auth.storageMode === "encrypted" && auth.status === "unlocked" ? (
            <TextButton
              color={colors.ink}
              onPress={() => {
                onClose();
                void auth.lock();
                router.replace("/(auth)/unlock");
              }}
            >
              Lock now
            </TextButton>
          ) : null}
        </View>

        <Rule />

        <View style={styles.section}>
          <AppText variant="label">This conversation</AppText>
          <AppText variant="meta">
            {chat?.last_message_at
              ? `Last activity ${formatFullTimestamp(chat.last_message_at)}`
              : "No activity recorded."}
          </AppText>
          <AppText variant="meta">
            {chat && chat.unread_count > 0
              ? `${chat.unread_count} unread`
              : "No unread messages"}
            {chat?.muted ? " · muted" : ""}
            {chat?.archived ? " · archived" : ""}
          </AppText>
          {chat && chat.unread_count > 0 ? (
            <TextButton
              onPress={() => {
                onMarkRead();
                onClose();
              }}
            >
              Mark as read
            </TextButton>
          ) : null}
          {onExport ? (
            <TextButton onPress={onExport} color={colors.moss}>
              Export loaded messages
            </TextButton>
          ) : null}
        </View>

        <Rule />

        <View style={styles.section}>
          <AppText variant="label">Chat actions</AppText>
          <View style={styles.inlineWrap}>
            <TextButton
              onPress={() => {
                if (chat) toggleStar(chat.id);
              }}
              color={local.starred ? colors.ink : colors.moss}
            >
              {local.starred ? "Unstar" : "Star"}
            </TextButton>
            <TextButton
              onPress={() => {
                if (!chat) return;
                setPin(chat.id, !pinned);
                void api
                  .updateChat(chat.id, { pinned: !pinned })
                  .catch(() => {
                    // Local pin still works if the server is unreachable.
                  });
              }}
              color={pinned ? colors.ink : colors.moss}
            >
              {pinned ? "Unpin" : "Pin"}
            </TextButton>
          </View>
          {labelDraft === null ? (
            <View style={styles.labels}>
              <AppText variant="meta">
                {local.labels && local.labels.length > 0
                  ? `Labels: ${local.labels.join(", ")}`
                  : "No labels."}
              </AppText>
              <TextButton
                onPress={() => setLabelDraft((local.labels ?? []).join(", "))}
                color={colors.moss}
                disabled={!chat}
              >
                Edit labels
              </TextButton>
            </View>
          ) : (
            <View style={styles.labels}>
              <TextInput
                value={labelDraft}
                onChangeText={setLabelDraft}
                placeholder="work, family, beta"
                placeholderTextColor={colors.moss}
                accessibilityLabel="Labels, comma separated"
                selectionColor={colors.signal}
                style={styles.labelInput}
              />
              <View style={styles.inlineWrap}>
                <TextButton
                  onPress={() => {
                    if (chat) {
                      setLabels(
                        chat.id,
                        labelDraft.split(",").map((label) => label.trim()).filter(Boolean),
                      );
                    }
                    setLabelDraft(null);
                  }}
                >
                  Save labels
                </TextButton>
                <TextButton onPress={() => setLabelDraft(null)} color={colors.moss}>
                  Cancel
                </TextButton>
              </View>
            </View>
          )}
        </View>

        <Rule />
        <TextButton
          color={colors.moss}
          onPress={() => {
            onClose();
            router.push("/(app)/settings");
          }}
        >
          Settings
        </TextButton>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 18 },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
    paddingTop: 4,
  },
  headerBody: { flex: 1, gap: 3 },
  section: { gap: 5 },
  inline: { flexDirection: "row", alignItems: "center", gap: 7 },
  inlineWrap: { flexDirection: "row", alignItems: "center", gap: 14, flexWrap: "wrap" },
  labels: { gap: 4 },
  labelInput: {
    minHeight: 40,
    borderBottomWidth: 1,
    borderBottomColor: colors.edge,
    color: colors.ink,
    fontSize: 15,
    paddingVertical: 8,
  },
});
