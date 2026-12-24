import { useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import type { ChatParticipant, Contact } from "@ppipac/contracts";

import type { BetaChat, BetaMessage, ChatSource } from "@/lib/types";
import { tapLight } from "@/lib/haptics";
import { useI18n } from "@/lib/i18n";
import { openWhatsAppCall, whatsappCallPhone } from "@/lib/whatsapp-call";
import { senderProfile } from "@/lib/sender-label";
import { createStyles, useThemeVersion, colors, radius } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { IconButton } from "./ui/button";
import { SenderAvatar } from "./chat-avatar";
import { Icon } from "./ui/icons";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

/**
 * The contact book row for a sender: exact id first, then the number part of
 * the JID. A LID contact often stores the LID itself as its phone, which is
 * fine for finding the name (the number stays hidden downstream).
 */
function findContact(
  contacts: readonly Contact[],
  senderId: string,
): Contact | undefined {
  const exact = contacts.find((contact) => contact.id === senderId);
  if (exact) return exact;
  const user = digits(senderId.split("@")[0] ?? "");
  if (user.length < 6) return undefined;
  return contacts.find(
    (contact) => digits(contact.phone_number ?? "") === user,
  );
}

function adminLabel(admin: ChatParticipant["admin"]): string {
  return admin === "superadmin"
    ? "contact.superAdmin"
    : admin
      ? "contact.groupAdmin"
      : "";
}

/**
 * The person behind one group bubble: photo, the best name anyone knows, the
 * number they actually shared, and their group role.
 *
 * It is deliberately not a chat opener. `POST /chats/direct` only accepts a
 * ppipac username, so a WhatsApp member cannot be messaged from here; the
 * sheet copies the number instead of promising a DM the API cannot open.
 */
export function ContactProfileSheet({
  chatId,
  chatTitle,
  source,
  sender,
  participants,
  contacts,
  onClose,
}: {
  /** The group chat, used to fetch this sender's photo. */
  chatId: string;
  chatTitle: string;
  /** The chat's source; WhatsApp chats can start a call, others cannot. */
  source: ChatSource;
  sender: BetaMessage | null;
  participants: readonly ChatParticipant[];
  contacts: readonly Contact[];
  onClose: () => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  // The Sheet animates out after `sender` is cleared, so the last person stays
  // on screen for that frame instead of flashing a placeholder.
  const lastSender = useRef<BetaMessage | null>(null);
  if (sender) lastSender.current = sender;
  const active = sender ?? lastSender.current;
  if (!active) return null;

  const senderId = active.sender_id?.trim() ?? "";
  const participant =
    participants.find((item) => item.id === senderId) ?? null;
  const contact = findContact(contacts, senderId);
  const profile = senderProfile({
    senderId,
    senderName: active.sender_name,
    chatTitle,
    participant,
    contactName: contact?.name,
    contactPhone: contact?.phone_number,
  });
  const roleKey = adminLabel(profile.admin);
  const role = roleKey
    ? t(roleKey as "contact.superAdmin" | "contact.groupAdmin")
    : "";
  const phone = profile.phone;
  const contactId = contact?.id ?? participant?.id ?? senderId;
  const sheetPhone = whatsappCallPhone({
    chat: { id: chatId, title: chatTitle, kind: "direct", source } as BetaChat,
    participants,
    contacts,
    messages: [active],
  });
  const dialablePhone = sheetPhone ?? phone;

  function copy() {
    if (!phone) return;
    Clipboard.setStringAsync(phone.replace(/[\s()-]/g, "")).catch(() => {});
    tapLight();
    onClose();
  }

  function dial() {
    if (!dialablePhone) return;
    tapLight();
    void openWhatsAppCall(dialablePhone);
  }

  return (
    <Sheet visible={sender !== null} onClose={onClose} maxHeightRatio={0.6}>
      <View style={styles.content}>
        <View style={styles.topBar}>
          <IconButton
            icon="close"
            label={t("contact.closeProfile")}
            color={colors.mutedStrong}
            onPress={onClose}
          />
        </View>

        <View style={styles.identity}>
          <SenderAvatar
            chatId={chatId}
            senderId={senderId}
            title={profile.name}
            size={96}
            enlarge
          />
          <AppText variant="title" style={styles.name} numberOfLines={2}>
            {profile.name}
          </AppText>
          {phone ? (
            <AppText variant="meta" style={styles.centered}>
              {phone}
            </AppText>
          ) : null}
          {role ? (
            <View style={styles.badge}>
              <AppText variant="micro" color={colors.accent}>
                {role}
              </AppText>
            </View>
          ) : null}
        </View>

        <Rule />

        {phone ? (
          <View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("call.button")}
              onPress={dial}
              style={({ pressed }) => [
                styles.action,
                pressed ? { backgroundColor: colors.wash } : null,
              ]}
            >
              <Icon name="phone" size={19} color={colors.ink} />
              <AppText variant="body">{t("call.button")}</AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("contact.copyNumber")}
              onPress={copy}
              style={({ pressed }) => [
                styles.action,
                pressed ? { backgroundColor: colors.wash } : null,
              ]}
            >
              <Icon name="copy" size={19} color={colors.ink} />
              <AppText variant="body">{t("contact.copyNumber")}</AppText>
            </Pressable>
            <Rule />
          </View>
        ) : (
          <AppText variant="micro" style={styles.note}>
            {t("contact.numberNotShared")}
          </AppText>
        )}
      </View>
    </Sheet>
  );
}

const styles = createStyles(() => ({
  content: { gap: 12 },
  topBar: { flexDirection: "row", alignItems: "center" },
  identity: { alignItems: "center", gap: 5, paddingTop: 2 },
  name: { textAlign: "center" },
  centered: { textAlign: "center" },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.highlight,
  },
  action: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 54,
    paddingVertical: 8,
  },
  note: { paddingTop: 2 },
}));
