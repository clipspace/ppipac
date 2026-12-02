import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import type { Chat, Contact } from "@ppipac/contracts";

import { formatFullTimestamp, formatPhone } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useCachedData, queryKeys } from "@/lib/query";
import { useRealtime } from "@/lib/realtime";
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
}: {
  open: boolean;
  chat: Chat | null;
  onClose: () => void;
  onMarkRead: () => void;
}) {
  const auth = useAuth();
  const realtime = useRealtime();
  const router = useRouter();
  const contacts = useCachedData<Contact[]>(queryKeys.contacts) ?? [];

  const contact = chat
    ? contacts.find(
        (item) =>
          item.name === chat.title ||
          (item.phone_number !== null &&
            chat.title.replace(/[\s()-]/g, "") ===
              item.phone_number.replace(/[\s()-]/g, "")),
      )
    : undefined;

  const sourceLabel = chat?.source === "whatsapp" ? "WhatsApp" : "Local";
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
              {sourceLabel}
              {chat ? ` · ${chat.kind}` : ""}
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
              name={realtime.whatsapp?.state === "connected" ? "wifi" : "wifiOff"}
              size={16}
              color={
                realtime.whatsapp?.state === "connected" ? colors.ink : colors.signal
              }
            />
            <AppText variant="body">
              {sourceLabel} ·{" "}
              {realtime.whatsapp?.state === "connected"
                ? "connected"
                : (realtime.whatsapp?.state ?? "unknown")}
            </AppText>
          </View>
          <TextButton
            onPress={() => {
              onClose();
              router.push("/(app)/connect");
            }}
            color={colors.moss}
          >
            Manage WhatsApp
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
});
