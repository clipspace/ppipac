import { useEffect, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import type { Contact } from "@ppipac/contracts";

import type { BetaChat } from "@/lib/types";
import {
  accountForChat,
  accountStatusLabel,
  capabilitiesForChat,
  sourceLabel,
  supports,
} from "@/lib/beta";
import { formatFullTimestamp, formatPhone } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useCachedData, queryKeys } from "@/lib/query";
import { useCachedAccounts, useSources } from "@/lib/use-beta";
import { useRealtime } from "@/lib/realtime";
import { useChatPrefs } from "@/lib/local-prefs";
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
  const { sources } = useSources();
  const account = accountForChat(chat, accounts);
  const capabilities = capabilitiesForChat(chat, accounts, sources);
  const { prefs, toggleStar, togglePin, setLabels } = useChatPrefs();
  const local = chat ? (prefs[chat.id] ?? {}) : {};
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
  const featureList = [
    supports(capabilities, "reactions") ? "reactions" : null,
    supports(capabilities, "replies") ? "replies" : null,
    supports(capabilities, "threads") ? "threads" : null,
    supports(capabilities, "edits") ? "edits" : null,
    supports(capabilities, "deletes") ? "deletes" : null,
    supports(capabilities, "native_polls")
      ? "native polls"
      : supports(capabilities, "local_polls")
        ? "local polls"
        : null,
    supports(capabilities, "voice") ? "voice" : null,
  ]
    .filter(Boolean)
    .join(", ");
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
          <AppText variant="meta">
            {featureList ? `This source supports ${featureList}.` : "No optional capabilities are advertised."}
          </AppText>
          <TextButton
            onPress={() => {
              onClose();
              router.push("/(app)/accounts");
            }}
            color={colors.moss}
          >
            Manage accounts &amp; sources
          </TextButton>
        </View>

        <Rule />

        <View style={styles.section}>
          <AppText variant="label">Vault</AppText>
          <AppText variant="body">{storageLabel}</AppText>
          <AppText variant="meta">
            {auth.storageMode === "plain"
              ? "Anyone who can read the server files can read these messages."
              : "The server can read this conversation while the vault is unlocked. WhatsApp also encrypts its own transport."}
          </AppText>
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
          <AppText variant="label">On this device</AppText>
          <AppText variant="meta">
            Star, pin and labels are stored only on this phone. The beta API has
            no write endpoints for them yet.
          </AppText>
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
                if (chat) togglePin(chat.id);
              }}
              color={local.pinned ? colors.ink : colors.moss}
            >
              {local.pinned ? "Unpin" : "Pin"}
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
