//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import type { ChatParticipant, Contact } from "@ppipac/contracts";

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
import {
  chooseChatWallpaper,
  clearChatWallpaper,
} from "@/lib/appearance-extras";
import { pickImages } from "@/lib/media";
import { api } from "@/lib/api";
import { offlineCopy } from "@/lib/offline";
import { useOffline } from "@/lib/use-offline";
import { colors, fonts, radius } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { IconButton, TextButton } from "./ui/button";
import { ChatAvatar, SenderAvatar } from "./chat-avatar";
import { Icon, type IconName } from "./ui/icons";
import { MemberSheet, memberName, memberRoleLabel } from "./member-sheet";
import { Notice } from "./ui/notice";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

type DetailsTab = "members" | "info";

/**
 * Where the details sheet can rest: a compact glance, the familiar tall view,
 * and the whole screen for a long member list.
 */
const DETAILS_SNAP_POINTS = [0.5, 0.9, 1] as const;

/** A round action under the profile photo, the way WhatsApp stacks them. */
function ProfileAction({
  icon,
  label,
  onPress,
  tone = colors.text,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  tone?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.action, pressed ? { opacity: 0.7 } : null]}
    >
      <View style={styles.actionCircle}>
        <Icon name={icon} size={21} color={tone} />
      </View>
      <AppText variant="micro" color={colors.mutedStrong} numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

export function DetailsSheet({
  open,
  chat,
  participants = [],
  onClose,
  onSearch,
  onMarkRead,
  onExport,
}: {
  open: boolean;
  chat: BetaChat | null;
  /** Group members, when the bridge has reported them. */
  participants?: ChatParticipant[];
  onClose: () => void;
  onSearch?: () => void;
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
  const [tab, setTab] = useState<DetailsTab>("members");
  const [actionError, setActionError] = useState<string | null>(null);
  /** The member whose contact sheet is open, if any. */
  const [member, setMember] = useState<ChatParticipant | null>(null);
  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  const [wallpaperError, setWallpaperError] = useState<string | null>(null);
  const { offline } = useOffline();

  useEffect(() => {
    setLabelDraft(null);
    setTab("members");
    setActionError(null);
    setMember(null);
    setWallpaperError(null);
  }, [chat?.id, open]);

  async function pickWallpaper() {
    if (!chat || wallpaperBusy) return;
    setWallpaperBusy(true);
    setWallpaperError(null);
    try {
      const [asset] = await pickImages(1);
      if (!asset) return;
      const saved = await chooseChatWallpaper(
        chat.id,
        asset,
        local.wallpaper ?? null,
      );
      if (!saved) setWallpaperError("The image could not be saved on this device.");
    } catch (cause) {
      setWallpaperError(
        cause instanceof Error && cause.message
          ? cause.message
          : "The image could not be picked.",
      );
    } finally {
      setWallpaperBusy(false);
    }
  }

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

  const isGroup = chat?.kind === "group";
  const memberCount = participants.length;
  const showMembers = Boolean(isGroup && memberCount > 0);
  const activeTab: DetailsTab = showMembers ? tab : "info";
  const subtitle = chat
    ? [
        isGroup
          ? memberCount > 0
            ? `${memberCount} members`
            : "Group"
          : "Direct chat",
        source,
        account?.display_name,
        account && account.status !== "connected" ? accountStatus : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  const sortedParticipants = [...participants].sort((a, b) => {
    const rank = (participant: ChatParticipant) =>
      participant.admin === "superadmin" ? 0 : participant.admin ? 1 : 2;
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    return (a.name ?? a.phone_number ?? a.id).localeCompare(
      b.name ?? b.phone_number ?? b.id,
    );
  });

  function toggleMute() {
    if (!chat) return;
    // The server owns the mute flag; the line appears under the actions, in
    // this sheet, instead of a silent no-op.
    if (offline) {
      setActionError(offlineCopy("mute"));
      return;
    }
    setActionError(null);
    void api.updateChat(chat.id, { muted: !chat.muted }).catch(() => {
      // The sheet stays usable offline; the next sync corrects the flag.
    });
  }

  return (
    <Sheet
      visible={open}
      onClose={onClose}
      snapPoints={DETAILS_SNAP_POINTS}
      initialSnapIndex={1}
      header={
        <View style={styles.topBar}>
          <IconButton
            icon="close"
            label="Close details"
            color={colors.mutedStrong}
            onPress={onClose}
          />
        </View>
      }
    >
      <View style={styles.content}>
        <View style={styles.identity}>
          {chat ? (
            <ChatAvatar chatId={chat.id} title={chat.title} size={96} enlarge />
          ) : null}
          <AppText variant="title" style={styles.identityName} numberOfLines={2}>
            {chat?.title ?? "Conversation"}
          </AppText>
          {subtitle ? (
            <AppText variant="micro" style={styles.identityMeta}>
              {subtitle}
            </AppText>
          ) : null}
        </View>

        <View style={styles.actions}>
          {onSearch ? (
            <ProfileAction icon="search" label="Search" onPress={onSearch} />
          ) : null}
          <ProfileAction
            icon="bell"
            label={chat?.muted ? "Unmute" : "Mute"}
            tone={chat?.muted ? colors.accent : colors.text}
            onPress={toggleMute}
          />
          {onExport ? (
            <ProfileAction icon="download" label="Export" onPress={onExport} />
          ) : null}
        </View>

        {actionError ? (
          <View style={styles.actionNotice}>
            <Notice tone="offline">{actionError}</Notice>
          </View>
        ) : null}

        {showMembers ? (
          <View style={styles.tabs}>
            {(
              [
                ["members", `Members ${memberCount}`],
                ["info", "Info"],
              ] as const
            ).map(([id, label]) => {
              const active = activeTab === id;
              return (
                <Pressable
                  key={id}
                  onPress={() => setTab(id)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  style={({ pressed }) => [
                    styles.tab,
                    pressed ? { opacity: 0.7 } : null,
                  ]}
                >
                  <AppText
                    variant="body"
                    color={active ? colors.text : colors.muted}
                    style={active ? styles.tabLabelActive : undefined}
                  >
                    {label}
                  </AppText>
                  <View
                    style={[
                      styles.tabUnderline,
                      active ? styles.tabUnderlineActive : null,
                    ]}
                  />
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {activeTab === "members" && chat ? (
          <View style={styles.memberList}>
            {sortedParticipants.map((participant) => {
              const name = memberName(participant);
              const role = memberRoleLabel(participant.admin);
              return (
                <Pressable
                  key={participant.id}
                  onPress={() => setMember(participant)}
                  accessibilityRole="button"
                  accessibilityLabel={`${name}, ${role.toLowerCase()}. Opens contact actions.`}
                  style={({ pressed }) => [
                    styles.memberRow,
                    pressed ? { backgroundColor: colors.wash } : null,
                  ]}
                >
                  <SenderAvatar
                    chatId={chat.id}
                    senderId={participant.id}
                    title={name}
                    size={44}
                    enlarge={false}
                  />
                  <View style={styles.memberBody}>
                    <AppText variant="body" numberOfLines={1}>
                      {name}
                    </AppText>
                    {participant.name && participant.phone_number ? (
                      <AppText variant="micro" numberOfLines={1}>
                        {formatPhone(participant.phone_number)}
                      </AppText>
                    ) : null}
                  </View>
                  {participant.admin ? (
                    <View style={styles.adminBadge}>
                      <AppText variant="micro" color={colors.accent}>
                        {role}
                      </AppText>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : (
          <>
            {!isGroup ? (
              <>
                <View style={styles.section}>
                  <AppText variant="label">Contact</AppText>
                  <AppText variant="body">
                    {contact?.name ?? chat?.title ?? "—"}
                  </AppText>
                  {contact?.phone_number ? (
                    <AppText variant="meta">
                      {formatPhone(contact.phone_number)}
                    </AppText>
                  ) : chat?.title.match(/^\+?\d[\d\s()-]{6,}$/) ? (
                    <AppText variant="meta">{formatPhone(chat.title)}</AppText>
                  ) : (
                    <AppText variant="meta">
                      No phone number on this contact.
                    </AppText>
                  )}
                </View>
                <Rule />
              </>
            ) : null}

            <View style={styles.section}>
              <AppText variant="label">Source</AppText>
              <View style={styles.inline}>
                <Icon
                  name={
                    account
                      ? "server"
                      : realtime.whatsapp?.state === "connected"
                        ? "wifi"
                        : "wifiOff"
                  }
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
                  {account ? ` · ${account.display_name}` : ""}
                  {account && account.status !== "connected"
                    ? ` · ${accountStatus}`
                    : ""}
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
              {auth.storageMode === "encrypted" &&
              auth.status === "unlocked" ? (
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
                    onPress={() =>
                      setLabelDraft((local.labels ?? []).join(", "))
                    }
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
                            labelDraft
                              .split(",")
                              .map((label) => label.trim())
                              .filter(Boolean),
                          );
                        }
                        setLabelDraft(null);
                      }}
                    >
                      Save labels
                    </TextButton>
                    <TextButton
                      onPress={() => setLabelDraft(null)}
                      color={colors.moss}
                    >
                      Cancel
                    </TextButton>
                  </View>
                </View>
              )}
            </View>

            {chat ? (
              <View style={styles.section}>
                <AppText variant="label">Wallpaper for this chat</AppText>
                <AppText variant="meta">
                  {local.wallpaper
                    ? "This chat uses its own image."
                    : "Using the default wallpaper."}
                </AppText>
                <View style={styles.inlineWrap}>
                  <TextButton
                    onPress={() => void pickWallpaper()}
                    disabled={wallpaperBusy}
                    color={colors.moss}
                  >
                    {local.wallpaper ? "Change image" : "Choose image"}
                  </TextButton>
                  {local.wallpaper ? (
                    <TextButton
                      onPress={() =>
                        void clearChatWallpaper(chat.id, local.wallpaper ?? null)
                      }
                      color={colors.moss}
                    >
                      Use default
                    </TextButton>
                  ) : null}
                </View>
                {wallpaperError ? (
                  <AppText variant="meta" color={colors.danger}>
                    {wallpaperError}
                  </AppText>
                ) : null}
              </View>
            ) : null}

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
          </>
        )}

        {chat ? (
          <MemberSheet
            chatId={chat.id}
            participant={member}
            onClose={() => setMember(null)}
          />
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 16 },
  topBar: { flexDirection: "row", alignItems: "center" },
  identity: { alignItems: "center", gap: 4, paddingTop: 2 },
  identityName: { textAlign: "center" },
  identityMeta: { textAlign: "center" },
  actions: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 30,
    paddingVertical: 2,
  },
  action: { alignItems: "center", gap: 6, width: 74 },
  actionNotice: { paddingHorizontal: 18, paddingTop: 10 },
  actionCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
  },
  tabs: {
    flexDirection: "row",
    gap: 26,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.rule,
  },
  tab: { paddingTop: 8, paddingBottom: 0, alignItems: "center", gap: 8 },
  tabLabelActive: { fontFamily: fonts.uiSemibold },
  tabUnderline: { height: 3, alignSelf: "stretch", borderRadius: 2 },
  tabUnderlineActive: { backgroundColor: colors.accent },
  memberList: { gap: 2 },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 7,
    paddingHorizontal: 6,
    marginHorizontal: -6,
    borderRadius: radius.card,
    minHeight: 52,
  },
  memberBody: { flex: 1, minWidth: 0, gap: 1 },
  adminBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.highlight,
  },
  section: { gap: 5 },
  inline: { flexDirection: "row", alignItems: "center", gap: 7 },
  inlineWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    flexWrap: "wrap",
  },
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
