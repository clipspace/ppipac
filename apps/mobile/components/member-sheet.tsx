//Co-created by ai DeepSeek V4.1 Flash 1017
import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import type { ChatParticipant } from "@ppipac/contracts";

import {
  participantDisplayName,
  type ContactDirectory,
} from "@/lib/contact-names";
import { translateCurrent, useI18n } from "@/lib/i18n";
import { buildContactSharePayload, shareText } from "@/lib/share";
import { tapLight } from "@/lib/haptics";
import { senderPhone, UNKNOWN_MEMBER } from "@/lib/sender-label";
import { colors, radius } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { IconButton } from "./ui/button";
import { SenderAvatar } from "./chat-avatar";
import { Icon, type IconName } from "./ui/icons";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

/**
 * The same fallback order the member list uses: a saved contact name, then a
 * valid member name, then the number the way a person reads it, then a neutral
 * unknown label — never a raw LID or masked phone placeholder.
 */
export function memberName(
  participant: ChatParticipant,
  directory?: ContactDirectory | null,
): string {
  return participantDisplayName(participant, directory, UNKNOWN_MEMBER);
}

export function memberRoleLabel(
  admin: ChatParticipant["admin"],
): string {
  return admin === "superadmin"
    ? translateCurrent("contact.superAdmin")
    : admin
      ? translateCurrent("contact.groupAdmin")
      : translateCurrent("contact.member");
}

/**
 * Bridge participants are addressed by a network id (a WhatsApp JID). Anything
 * without an `@` came from a ppipac-owned source and is treated as an instance
 * account rather than a network contact.
 */
function isNetworkContact(id: string): boolean {
  return id.includes("@");
}

function ActionRow({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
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
        <Icon name={icon} size={19} color={colors.ink} />
        <AppText variant="body">{label}</AppText>
      </Pressable>
      <Rule />
    </View>
  );
}

/**
 * A compact contact sheet for one group member, opened from the member list in
 * the conversation details. It carries only actions the API can actually
 * perform: the sheet is not a place to promise a DM the server cannot open.
 */
export function MemberSheet({
  chatId,
  participant,
  directory,
  onClose,
}: {
  /** The group chat, used to fetch this sender's photo. */
  chatId: string;
  participant: ChatParticipant | null;
  /** Merged contact/participant lookup for saved names and phones. */
  directory?: ContactDirectory | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  // The Sheet animates out after `participant` is cleared, so the last person
  // stays on screen for that frame instead of flashing a placeholder.
  const lastParticipant = useRef<ChatParticipant | null>(null);
  if (participant) lastParticipant.current = participant;
  const active = participant ?? lastParticipant.current;
  if (!active) return null;

  const name = memberName(active, directory);
  const role = memberRoleLabel(active.admin);
  const network = isNetworkContact(active.id);
  const phone = senderPhone(
    active.id,
    active,
    directory?.phoneFor(active.id) ?? null,
  );
  const memberId = active.id;
  const [shareError, setShareError] = useState<string | null>(null);

  function copy(value: string) {
    Clipboard.setStringAsync(value).catch(() => {});
    tapLight();
    onClose();
  }

  async function shareContact() {
    const payload = buildContactSharePayload({
      name,
      phone: phone ?? undefined,
      handle: network ? undefined : memberId,
      note: role || undefined,
    });
    if (!payload) return;
    setShareError(null);
    try {
      await shareText(payload);
      tapLight();
      onClose();
    } catch {
      setShareError(t("share.failed"));
    }
  }

  return (
    <Sheet visible={participant !== null} onClose={onClose} maxHeightRatio={0.72}>
      <View style={styles.content}>
        <View style={styles.topBar}>
          <IconButton
            icon="close"
            label={t("member.close")}
            color={colors.mutedStrong}
            onPress={onClose}
          />
        </View>

        <View style={styles.identity}>
          <SenderAvatar
            chatId={chatId}
            senderId={active.id}
            title={name}
            size={96}
            enlarge
          />
          <AppText variant="title" style={styles.name} numberOfLines={2}>
            {name}
          </AppText>
          {phone && name !== phone ? (
            <AppText variant="meta" style={styles.centered}>
              {phone}
            </AppText>
          ) : null}
          <View style={styles.badges}>
            <View
              style={[
                styles.badge,
                active.admin ? styles.roleBadge : styles.roleBadgeQuiet,
              ]}
            >
              <AppText
                variant="micro"
                color={active.admin ? colors.accent : colors.mutedStrong}
              >
                {role}
              </AppText>
            </View>
            <View style={[styles.badge, styles.roleBadgeQuiet]}>
              <Icon
                name={network ? "wifi" : "server"}
                size={13}
                color={colors.mutedStrong}
              />
              <AppText variant="micro" color={colors.mutedStrong}>
                {network
                  ? t("member.whatsappContact")
                  : t("member.ppipacAccount")}
              </AppText>
            </View>
          </View>
        </View>

        <Rule />

        {phone ? (
          <ActionRow
            icon="copy"
            label={t("contact.copyNumber")}
            onPress={() => copy(phone)}
          />
        ) : null}

        {network ? null : (
          <ActionRow
            icon="copy"
            label={t("member.copyHandle")}
            onPress={() => copy(active.id)}
          />
        )}

        <ActionRow
          icon="share"
          label={t("contact.shareContact")}
          onPress={() => void shareContact()}
        />
        {shareError ? (
          <AppText variant="micro" color={colors.danger}>
            {shareError}
          </AppText>
        ) : null}

        {!phone ? (
          <AppText variant="micro" style={styles.note}>
            {t("member.noNumber")}
          </AppText>
        ) : null}

        {network ? (
          <AppText variant="micro" style={styles.note}>
            {t("member.noDirect")}
          </AppText>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12 },
  topBar: { flexDirection: "row", alignItems: "center" },
  identity: { alignItems: "center", gap: 5, paddingTop: 2 },
  name: { textAlign: "center" },
  centered: { textAlign: "center" },
  badges: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
    justifyContent: "center",
    paddingTop: 4,
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  roleBadge: { backgroundColor: colors.highlight },
  roleBadgeQuiet: {
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
  },
  action: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 54,
    paddingVertical: 8,
  },
  note: { paddingTop: 2 },
});
