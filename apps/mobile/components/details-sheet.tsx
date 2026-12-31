//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import type { ChatParticipant, Contact } from "@ppipac/contracts";

import type { BetaChat } from "@/lib/types";
import {
  accountForChat,
  accountStatusLabel,
  groupAdminRole,
  groupMemberActionLabel,
  groupMemberActions,
  groupSelfIds,
  isGroupAdminRole,
  sourceLabel,
  type ChatGroupState,
  type GroupMemberAction,
} from "@/lib/beta";
import {
  buildContactDirectory,
  contactForChat,
  resolveChatTitle,
  validDisplayName,
  validPhoneNumber,
  validPhoneNumberForIdentity,
} from "@/lib/contact-names";
import { cachedDeviceContacts } from "@/lib/device-contacts";
import { formatFullTimestamp } from "@/lib/format";
import { tapLight } from "@/lib/haptics";
import { openChat } from "@/lib/chat-nav";
import { openWhatsAppCall, whatsappCallPhone } from "@/lib/whatsapp-call";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { useCachedData, queryClient, queryKeys } from "@/lib/query";
import { useCachedAccounts } from "@/lib/use-beta";
import { useRealtime } from "@/lib/realtime";
import {
  isWhatsAppLinked,
  whatsappUiState,
} from "@/lib/whatsapp-status";
import { useChatPrefs } from "@/lib/local-prefs";
import {
  chooseChatWallpaper,
  clearChatWallpaper,
} from "@/lib/appearance-extras";
import { pickImages } from "@/lib/media";
import {
  buildChatDeepLink,
  buildChatInfoSharePayload,
  buildContactSharePayload,
  shareText,
} from "@/lib/share";
import { api, describeError } from "@/lib/api";
import { effectiveNotificationLevel } from "@/lib/notification-level";
import { offlineCopy } from "@/lib/offline";
import { useOffline } from "@/lib/use-offline";
import { colors, fonts, radius } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { IconButton, TextButton } from "./ui/button";
import { useDialog } from "./ui/dialog";
import { ChatAvatar, SenderAvatar } from "./chat-avatar";
import { ChatMediaTab } from "./chat-media-tab";
import { Icon, type IconName } from "./ui/icons";
import { MemberSheet, memberName, memberRoleLabel } from "./member-sheet";
import { NotificationLevelSheet } from "./notification-level-sheet";
import { Notice } from "./ui/notice";
import { Rule } from "./ui/rule";
import { SettingsRow, SettingsSwitchRow, RowList } from "./ui/settings-row";
import { Sheet } from "./ui/sheet";
import { Section } from "./settings/section";

type DetailsTab = "members" | "info" | "media";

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

/** A muted line of fact, deliberately quieter than a tappable row. */
function InfoLine({ children }: { children: ReactNode }) {
  return (
    <AppText variant="meta" color={colors.moss}>
      {children}
    </AppText>
  );
}

/** One inline text field with its save/cancel pair. */
function InlineEditor({
  value,
  onChange,
  onSave,
  onCancel,
  placeholder,
  accessibilityLabel,
  multiline = false,
}: {
  value: string;
  onChange: (next: string) => void;
  onSave: () => void;
  onCancel: () => void;
  placeholder: string;
  accessibilityLabel: string;
  multiline?: boolean;
}) {
  const { t } = useI18n();
  return (
    <View style={styles.editor}>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.moss}
        accessibilityLabel={accessibilityLabel}
        selectionColor={colors.signal}
        multiline={multiline}
        style={[styles.field, multiline ? styles.fieldMultiline : null]}
      />
      <View style={styles.inlineWrap}>
        <TextButton onPress={onSave}>{t("details.save")}</TextButton>
        <TextButton onPress={onCancel} color={colors.moss}>
          {t("common.cancel")}
        </TextButton>
      </View>
    </View>
  );
}

function memberMenuIcon(action: GroupMemberAction): IconName {
  return action === "remove" ? "trash" : "user";
}

export function DetailsSheet({
  open,
  chat,
  participants = [],
  onClose,
  onSearch,
  onMarkRead,
  onExport,
  onOpenMessage,
}: {
  open: boolean;
  chat: BetaChat | null;
  /** Group members, when the bridge has reported them. */
  participants?: ChatParticipant[];
  onClose: () => void;
  onSearch?: () => void;
  onMarkRead: () => void;
  onExport?: () => void;
  /** Open a chat message from the Media tab (jump/scroll to it). */
  onOpenMessage?: (messageId: string) => void;
}) {
  const auth = useAuth();
  const realtime = useRealtime();
  const router = useRouter();
  const dialog = useDialog();
  const { t } = useI18n();
  const contacts = useCachedData<Contact[]>(queryKeys.contacts) ?? [];
  const contactDirectory = useMemo(
    () => buildContactDirectory(contacts, participants),
    [contacts, participants],
  );
  const resolvedChatTitle =
    resolveChatTitle(chat, contactDirectory, cachedDeviceContacts()) ??
    (chat ? t("chat.conversationFallback") : null);
  const { accounts } = useCachedAccounts();
  const account = accountForChat(chat, accounts);
  const { prefs, toggleStar, setPin, setLabels } = useChatPrefs();
  const local = chat ? (prefs[chat.id] ?? {}) : {};
  const pinned = Boolean(local.pinned || chat?.pinned);
  const notificationLevel = chat ? effectiveNotificationLevel(chat) : "all";
  const [labelDraft, setLabelDraft] = useState<string | null>(null);
  const [tab, setTab] = useState<DetailsTab>("members");
  const [levelOpen, setLevelOpen] = useState(false);
  /** The member whose contact sheet is open, if any. */
  const [member, setMember] = useState<ChatParticipant | null>(null);
  /** The member whose admin menu is expanded inline, if any. */
  const [memberMenu, setMemberMenu] = useState<string | null>(null);
  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  const [wallpaperError, setWallpaperError] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const { offline } = useOffline();

  /* ---------------------------------------------------------- group admin */

  // The signed-in account is matched to its stored member row; the server's
  // `viewer_admin` covers a row stored before the admin column was filled. The
  // server enforces the same rule independently on every mutating route.
  const selfIds = groupSelfIds(
    account?.remote_account_id ?? realtime.whatsapp?.phone_number,
  );
  const selfRole = groupAdminRole(participants, selfIds);
  const isGroupChat = chat?.kind === "group";

  const groupQuery = useQuery({
    queryKey: ["chat-group", chat?.id ?? ""],
    queryFn: () => api.chatGroup(chat?.id ?? ""),
    // A normal member gets a 403 here, which is exactly "not an admin".
    enabled: Boolean(open && isGroupChat && chat?.id),
    staleTime: 60_000,
    retry: false,
  });
  const group: ChatGroupState | undefined = groupQuery.data;
  const isAdmin = Boolean(
    isGroupChat &&
      (isGroupAdminRole(selfRole) || isGroupAdminRole(group?.viewer_admin ?? null)),
  );

  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addTarget, setAddTarget] = useState("");
  const [groupBusy, setGroupBusy] = useState<string | null>(null);
  const [groupError, setGroupError] = useState<string | null>(null);

  useEffect(() => {
    setLabelDraft(null);
    setTab("members");
    setLevelOpen(false);
    setMember(null);
    setMemberMenu(null);
    setNameDraft(null);
    setDescriptionDraft(null);
    setAddOpen(false);
    setAddTarget("");
    setGroupError(null);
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
      if (!saved) setWallpaperError(t("details.wallpaperSaveFailed"));
    } catch (cause) {
      setWallpaperError(
        cause instanceof Error && cause.message
          ? cause.message
          : t("details.wallpaperPickFailed"),
      );
    } finally {
      setWallpaperBusy(false);
    }
  }

  const contact = chat ? contactForChat(chat, contactDirectory) : null;
  const contactName =
    validDisplayName(contact?.name) ??
    validDisplayName(contact?.nickname) ??
    resolvedChatTitle;
  const contactPhone =
    (chat
      ? contactDirectory.phoneFor(chat.remote_id ?? chat.id)
      : null) ??
    (chat ? contactDirectory.phoneFor(chat.title) : null) ??
    validPhoneNumberForIdentity(contact?.id, contact?.phone_number) ??
    (chat ? validPhoneNumber(chat.title) : null);

  const callPhone = whatsappCallPhone({ chat, participants, contacts });

  const source = chat ? sourceLabel(chat.source) : t("details.conversation");
  const whatsappUi = whatsappUiState(realtime.whatsapp);
  const whatsappStatus =
    whatsappUi === "connected"
      ? t("status.stateConnected")
      : whatsappUi === "reconnecting"
        ? t("status.stateReconnecting")
        : whatsappUi === "pairing"
          ? t("status.statePairing")
          : whatsappUi === "error"
            ? t("status.stateError")
            : t("status.stateOffline");
  const accountStatus = account
    ? accountStatusLabel(account.status)
    : chat?.source === "whatsapp"
      ? whatsappStatus
      : t("details.notLinked");
  const storageLabel =
    auth.storageMode === "plain"
      ? t("details.plainStorage")
      : auth.status === "unlocked"
        ? t("details.encryptedUnlocked")
        : t("details.encryptedLocked");

  const isGroup = chat?.kind === "group";
  const memberCount = participants.length;
  const showMembers = Boolean(isGroup && memberCount > 0);
  const tabItems: Array<[DetailsTab, string]> = showMembers
    ? [
        ["members", t("details.membersTab", { count: memberCount })],
        ["info", t("details.infoTab")],
        ["media", t("details.mediaTab")],
      ]
    : [
        ["info", t("details.infoTab")],
        ["media", t("details.mediaTab")],
      ];
  const activeTab: DetailsTab = showMembers
    ? tab
    : tab === "media"
      ? "media"
      : "info";
  function openMediaMessage(messageId: string) {
    if (onOpenMessage) {
      onOpenMessage(messageId);
      return;
    }
    if (!chat) return;
    onClose();
    openChat(router, chat.id, { message: messageId });
  }
  const subtitle = chat
    ? [
        isGroup
          ? memberCount > 0
            ? t("chat.memberOther", { count: memberCount })
            : t("details.group")
          : t("details.directChat"),
        source,
        account?.display_name,
        account && account.status !== "connected" ? accountStatus : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  async function shareChat() {
    if (!chat) return;
    const url = buildChatDeepLink(chat.id) ?? undefined;
    const payload = isGroup
      ? buildChatInfoSharePayload({
          name: resolvedChatTitle ?? chat.title,
          details: [
            memberCount > 0
              ? t("chat.memberOther", { count: memberCount })
              : t("details.group"),
            source,
            group?.description?.trim() || null,
          ],
          url,
          title: t("details.share"),
        })
      : buildContactSharePayload({
          name: contactName ?? resolvedChatTitle ?? chat.title,
          phone: contactPhone ?? undefined,
          note: [t("details.directChat"), source].filter(Boolean).join(" · "),
          url,
        });
    if (!payload) return;
    setShareError(null);
    try {
      await shareText(payload);
      tapLight();
    } catch {
      setShareError(t("share.failed"));
    }
  }

  const sortedParticipants = [...participants].sort((a, b) => {
    const rank = (participant: ChatParticipant) =>
      participant.admin === "superadmin" ? 0 : participant.admin ? 1 : 2;
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    return memberName(a, contactDirectory).localeCompare(
      memberName(b, contactDirectory),
    );
  });

  /** Run one admin call, refresh the sheet's members and report failures. */
  async function runGroupAction(
    key: string,
    run: () => Promise<unknown>,
  ): Promise<boolean> {
    if (!chat || groupBusy !== null) return false;
    if (offline) {
      setGroupError(offlineCopy("mute"));
      return false;
    }
    setGroupBusy(key);
    setGroupError(null);
    try {
      await run();
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["chat-participants", chat.id],
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.chat(chat.id) }),
        groupQuery.refetch(),
      ]);
      return true;
    } catch (cause) {
      setGroupError(describeError(cause));
      return false;
    } finally {
      setGroupBusy(null);
    }
  }

  async function saveSubject() {
    if (!chat || nameDraft === null) return;
    const subject = nameDraft.trim();
    if (subject.length === 0) {
      setGroupError(t("details.groupNameEmpty"));
      return;
    }
    if (await runGroupAction("subject", () => api.updateGroupSubject(chat.id, subject))) {
      setNameDraft(null);
    }
  }

  async function saveDescription() {
    if (!chat || descriptionDraft === null) return;
    if (
      await runGroupAction("description", () =>
        api.updateGroupDescription(chat.id, descriptionDraft.trim()),
      )
    ) {
      setDescriptionDraft(null);
    }
  }

  async function addMember() {
    if (!chat) return;
    const target = addTarget.trim();
    if (!/^\+?[\d\s()-]{6,}$/.test(target)) {
      setGroupError(t("details.phoneInvalid"));
      return;
    }
    if (
      await runGroupAction("add", () =>
        api.updateGroupParticipants(chat.id, "add", [target]),
      )
    ) {
      setAddTarget("");
      setAddOpen(false);
    }
  }

  function memberAction(participant: ChatParticipant, action: GroupMemberAction) {
    if (!chat) return;
    const name = memberName(participant, contactDirectory);
    const run = () =>
      void runGroupAction(`${action}:${participant.id}`, () =>
        api.updateGroupParticipants(chat.id, action, [participant.id]),
      );
    setMemberMenu(null);
    if (action === "remove") {
      dialog.show({
        title: t("details.removeMemberTitle", { name }),
        message: t("details.removeMemberBody"),
        actions: [
          { label: t("common.cancel"), cancel: true },
          { label: t("details.remove"), destructive: true, onPress: run },
        ],
      });
      return;
    }
    run();
  }

  function confirmLeave() {
    if (!chat) return;
    dialog.show({
      title: t("details.leaveTitle"),
      message: t("details.leaveBody"),
      actions: [
        { label: t("common.cancel"), cancel: true },
        {
          label: t("details.leave"),
          destructive: true,
          onPress: () => {
            void runGroupAction("leave", async () => {
              await api.leaveGroup(chat.id);
              onClose();
            });
          },
        },
      ],
    });
  }

  function toggleGroupSetting(
    key: "announcement" | "locked" | "approval_required",
    value: boolean,
  ) {
    if (!chat) return;
    void runGroupAction(key, () =>
      api.updateGroupSettings(chat.id, { [key]: value }),
    );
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
            label={t("details.closeInfo")}
            color={colors.mutedStrong}
            onPress={onClose}
          />
          <AppText variant="section" style={styles.headerTitle} numberOfLines={1}>
            {resolvedChatTitle ?? t("details.chatInfo")}
          </AppText>
        </View>
      }
    >
      <View style={styles.content}>
        <View style={styles.identity}>
          {chat ? (
            <ChatAvatar
              chatId={chat.id}
              title={resolvedChatTitle ?? chat.title}
              size={96}
              enlarge
            />
          ) : null}
          {subtitle ? (
            <AppText variant="micro" style={styles.identityMeta}>
              {subtitle}
            </AppText>
          ) : null}
        </View>

        <View style={styles.actions}>
          {onSearch ? (
            <ProfileAction
              icon="search"
              label={t("details.search")}
              onPress={onSearch}
            />
          ) : null}
          <ProfileAction
            icon={notificationLevel === "none" ? "bellOff" : "bell"}
            label={
              notificationLevel === "mentions"
                ? t("chat.mentions")
                : notificationLevel === "none"
                  ? t("chat.muted")
                  : t("notifications.title")
            }
            tone={notificationLevel === "all" ? colors.text : colors.accent}
            onPress={() => setLevelOpen(true)}
          />
          {onExport ? (
            <ProfileAction
              icon="download"
              label={t("details.export")}
              onPress={onExport}
            />
          ) : null}
          {chat ? (
            <ProfileAction
              icon="share"
              label={t("details.share")}
              onPress={() => void shareChat()}
            />
          ) : null}
        </View>
        {shareError ? (
          <Notice tone="danger">{shareError}</Notice>
        ) : null}

        <View style={styles.tabs}>
          {tabItems.map(([id, label]) => {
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

        {activeTab === "members" && chat ? (
          <>
            <View style={styles.memberList}>
              {sortedParticipants.map((participant) => {
                const name = memberName(participant, contactDirectory);
                const phone =
                  contactDirectory.phoneFor(participant.id) ??
                  validPhoneNumberForIdentity(
                    participant.id,
                    participant.phone_number,
                  );
                const role = memberRoleLabel(participant.admin);
                const actions = isAdmin
                  ? groupMemberActions({ participant, selfIds, selfRole })
                  : [];
                const menuOpen = memberMenu === participant.id;
                return (
                  <View key={participant.id}>
                    <Pressable
                      onPress={() => setMember(participant)}
                      accessibilityRole="button"
                      accessibilityLabel={t("details.memberA11y", {
                        name,
                        role: role.toLowerCase(),
                      })}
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
                        {phone && name !== phone ? (
                          <AppText variant="micro" numberOfLines={1}>
                            {phone}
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
                      {actions.length > 0 ? (
                        <IconButton
                          icon="more"
                          label={t("details.adminActionsFor", { name })}
                          size={18}
                          color={colors.moss}
                          onPress={() =>
                            setMemberMenu(menuOpen ? null : participant.id)
                          }
                        />
                      ) : null}
                    </Pressable>
                    {menuOpen && actions.length > 0 ? (
                      <View style={styles.memberMenu}>
                        <RowList>
                          {actions.map((action) => (
                            <SettingsRow
                              key={action}
                              icon={memberMenuIcon(action)}
                              label={groupMemberActionLabel(action)}
                              danger={action === "remove"}
                              onPress={() => memberAction(participant, action)}
                            />
                          ))}
                        </RowList>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>

            {isAdmin ? (
              <View style={styles.section}>
                {addOpen ? (
                  <InlineEditor
                    value={addTarget}
                    onChange={setAddTarget}
                    onSave={() => void addMember()}
                    onCancel={() => {
                      setAddOpen(false);
                      setAddTarget("");
                    }}
                    placeholder={t("details.addMemberPlaceholder")}
                    accessibilityLabel={t("details.addMemberPhoneA11y")}
                  />
                ) : (
                  <RowList>
                    <SettingsRow
                      icon="user"
                      label={t("details.addMember")}
                      onPress={() => setAddOpen(true)}
                    />
                  </RowList>
                )}
              </View>
            ) : null}
          </>
        ) : activeTab === "media" && chat ? (
          <ChatMediaTab
            chatId={chat.id}
            onOpenMessage={openMediaMessage}
            contactDirectory={contactDirectory}
          />
        ) : (
          <>
            {isAdmin && chat ? (
              <Section title={t("details.sectionAdmin")}>
                {groupQuery.isLoading && !group ? (
                  <InfoLine>{t("details.loadingGroupSettings")}</InfoLine>
                ) : null}
                {groupQuery.isError ? (
                  <InfoLine>{t("details.groupSettingsFailed")}</InfoLine>
                ) : null}
                {nameDraft !== null ? (
                  <InlineEditor
                    value={nameDraft}
                    onChange={setNameDraft}
                    onSave={() => void saveSubject()}
                    onCancel={() => setNameDraft(null)}
                    placeholder={t("details.groupNamePlaceholder")}
                    accessibilityLabel={t("details.groupName")}
                  />
                ) : (
                  <RowList>
                    <SettingsRow
                      icon="chat"
                      label={t("details.groupName")}
                      value={group?.subject ?? resolvedChatTitle ?? chat.title}
                      onPress={() =>
                        setNameDraft(group?.subject ?? chat.title)
                      }
                    />
                    {descriptionDraft === null ? (
                      <SettingsRow
                        icon="edit"
                        label={t("details.description")}
                        value={group?.description?.trim() || t("details.addOne")}
                        onPress={() =>
                          setDescriptionDraft(group?.description ?? "")
                        }
                      />
                    ) : null}
                    <SettingsSwitchRow
                      icon="bellOff"
                      label={t("details.announcementOnly")}
                      hint={t("details.announcementOnlyHint")}
                      value={group?.announce === true}
                      disabled={!group || groupBusy !== null}
                      onValueChange={(next) =>
                        toggleGroupSetting("announcement", next)
                      }
                    />
                    <SettingsSwitchRow
                      icon="lock"
                      label={t("details.lockedGroup")}
                      hint={t("details.lockedGroupHint")}
                      value={group?.locked === true}
                      disabled={!group || groupBusy !== null}
                      onValueChange={(next) => toggleGroupSetting("locked", next)}
                    />
                    <SettingsSwitchRow
                      icon="user"
                      label={t("details.approveNewMembers")}
                      hint={t("details.approveNewMembersHint")}
                      value={group?.approval_required === true}
                      disabled={!group || groupBusy !== null}
                      onValueChange={(next) =>
                        toggleGroupSetting("approval_required", next)
                      }
                    />
                  </RowList>
                )}
                {descriptionDraft !== null ? (
                  <InlineEditor
                    value={descriptionDraft}
                    onChange={setDescriptionDraft}
                    onSave={() => void saveDescription()}
                    onCancel={() => setDescriptionDraft(null)}
                    placeholder={t("details.groupDescriptionPlaceholder")}
                    accessibilityLabel={t("details.groupDescriptionA11y")}
                    multiline
                  />
                ) : null}
                <View style={styles.adminDanger}>
                  <RowList>
                    <SettingsRow
                      icon="logout"
                      label={t("details.leaveGroup")}
                      danger
                      onPress={confirmLeave}
                    />
                  </RowList>
                </View>
              </Section>
            ) : null}

            {isAdmin ? <Rule /> : null}

            {groupError ? (
              <Notice tone="danger">{groupError}</Notice>
            ) : null}

            {!isGroup ? (
              <Section title={t("details.sectionContact")}>
                <InfoLine>{contactName ?? "—"}</InfoLine>
                {contactPhone ? (
                  <InfoLine>{contactPhone}</InfoLine>
                ) : (
                  <InfoLine>{t("details.noPhone")}</InfoLine>
                )}
                {callPhone ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("call.button")}
                    onPress={() => {
                      tapLight();
                      void openWhatsAppCall(callPhone);
                    }}
                    style={({ pressed }) => [
                      styles.callRow,
                      pressed ? { opacity: 0.7 } : null,
                    ]}
                  >
                    <Icon name="phone" size={17} color={colors.accent} />
                    <AppText variant="body">{t("call.button")}</AppText>
                  </Pressable>
                ) : null}
              </Section>
            ) : null}

            <Section title={t("details.sectionSource")}>
              <View style={styles.inline}>
                <Icon
                  name={
                    account
                      ? "server"
                      : isWhatsAppLinked(realtime.whatsapp)
                        ? "wifi"
                        : "wifiOff"
                  }
                  size={16}
                  color={
                    account?.status === "error" ||
                    (!account &&
                      (whatsappUi === "error" || whatsappUi === "disconnected"))
                      ? colors.signal
                      : account?.status === "reconnecting" ||
                          (!account && whatsappUi === "reconnecting")
                        ? colors.moss
                        : colors.ink
                  }
                />
                <InfoLine>
                  {source}
                  {account ? ` · ${account.display_name}` : ""}
                  {account && account.status !== "connected"
                    ? ` · ${accountStatus}`
                    : ""}
                </InfoLine>
              </View>
              {account?.last_error ? (
                <AppText variant="meta" color={colors.danger}>
                  {account.last_error}
                </AppText>
              ) : null}
              <RowList>
                <SettingsRow
                  icon="server"
                  label={t("details.manageAccounts")}
                  onPress={() => {
                    onClose();
                    router.push("/(app)/accounts");
                  }}
                />
              </RowList>
            </Section>

            <Section title={t("details.sectionVault")}>
              <InfoLine>{storageLabel}</InfoLine>
              {auth.storageMode === "plain" ? (
                <InfoLine>{t("details.plainWarning")}</InfoLine>
              ) : null}
              {auth.storageMode === "encrypted" &&
              auth.status === "unlocked" ? (
                <RowList>
                  <SettingsRow
                    icon="lock"
                    label={t("details.lockNow")}
                    danger
                    onPress={() => {
                      dialog.show({
                        title: t("details.lockTitle"),
                        message: t("details.lockBody"),
                        actions: [
                          { label: t("common.cancel"), cancel: true },
                          {
                            label: t("details.lock"),
                            destructive: true,
                            onPress: () => {
                              onClose();
                              void auth.lock();
                              router.replace("/(auth)/unlock");
                            },
                          },
                        ],
                      });
                    }}
                  />
                </RowList>
              ) : null}
            </Section>

            <Section title={t("details.sectionConversation")}>
              <InfoLine>
                {chat?.last_message_at
                  ? t("details.lastActivity", {
                      time: formatFullTimestamp(chat.last_message_at),
                    })
                  : t("details.noActivity")}
              </InfoLine>
              <InfoLine>
                {chat && chat.unread_count > 0
                  ? t(
                      chat.unread_count === 1
                        ? "details.unreadOne"
                        : "details.unreadOther",
                      { count: chat.unread_count },
                    )
                  : t("details.noUnread")}
                {chat && notificationLevel === "none"
                  ? t("details.mutedSuffix")
                  : chat && notificationLevel === "mentions"
                    ? t("details.mentionsSuffix")
                    : ""}
                {chat?.archived ? t("details.archivedSuffix") : ""}
              </InfoLine>
              <RowList>
                {chat && chat.unread_count > 0 ? (
                  <SettingsRow
                    icon="checks"
                    label={t("details.markAsRead")}
                    onPress={() => {
                      onMarkRead();
                      onClose();
                    }}
                  />
                ) : null}
                {onExport ? (
                  <SettingsRow
                    icon="download"
                    label={t("details.exportLoaded")}
                    onPress={onExport}
                  />
                ) : null}
              </RowList>
            </Section>

            <Section title={t("details.sectionChatActions")}>
              <RowList>
                <SettingsRow
                  icon="star"
                  label={local.starred ? t("details.unstar") : t("details.star")}
                  onPress={() => {
                    if (chat) toggleStar(chat.id);
                  }}
                />
                <SettingsRow
                  icon="pin"
                  label={pinned ? t("details.unpin") : t("details.pin")}
                  onPress={() => {
                    if (!chat) return;
                    setPin(chat.id, !pinned);
                    void api
                      .updateChat(chat.id, { pinned: !pinned })
                      .catch(() => {
                        // Local pin still works if the server is unreachable.
                      });
                  }}
                />
              </RowList>
              {labelDraft === null ? (
                <View style={styles.labels}>
                  <InfoLine>
                    {local.labels && local.labels.length > 0
                      ? t("details.labelsPrefix", {
                          labels: local.labels.join(", "),
                        })
                      : t("details.noLabels")}
                  </InfoLine>
                  <RowList>
                    <SettingsRow
                      icon="edit"
                      label={t("details.editLabels")}
                      onPress={() =>
                        setLabelDraft((local.labels ?? []).join(", "))
                      }
                    />
                  </RowList>
                </View>
              ) : (
                <InlineEditor
                  value={labelDraft}
                  onChange={setLabelDraft}
                  placeholder={t("details.labelsPlaceholder")}
                  accessibilityLabel={t("details.labelsA11y")}
                  onSave={() => {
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
                  onCancel={() => setLabelDraft(null)}
                />
              )}
            </Section>

            {chat ? (
              <Section title={t("details.sectionWallpaper")}>
                <InfoLine>
                  {local.wallpaper
                    ? t("details.ownWallpaper")
                    : t("details.defaultWallpaper")}
                </InfoLine>
                <RowList>
                  <SettingsRow
                    icon="image"
                    label={
                      local.wallpaper
                        ? t("details.changeImage")
                        : t("details.chooseImage")
                    }
                    onPress={() => void pickWallpaper()}
                  />
                  {local.wallpaper ? (
                    <SettingsRow
                      icon="close"
                      label={t("details.useDefault")}
                      onPress={() =>
                        void clearChatWallpaper(chat.id, local.wallpaper ?? null)
                      }
                    />
                  ) : null}
                </RowList>
                {wallpaperError ? (
                  <AppText variant="meta" color={colors.danger}>
                    {wallpaperError}
                  </AppText>
                ) : null}
              </Section>
            ) : null}

            <Section title={t("details.sectionSettings")}>
              <RowList>
                <SettingsRow
                  icon="settings"
                  label={t("details.openSettings")}
                  onPress={() => {
                    onClose();
                    router.push("/(app)/settings");
                  }}
                />
              </RowList>
            </Section>
          </>
        )}

        {chat ? (
          <NotificationLevelSheet
            visible={levelOpen}
            chat={chat}
            onClose={() => setLevelOpen(false)}
          />
        ) : null}

        {chat ? (
          <MemberSheet
            chatId={chat.id}
            participant={member}
            directory={contactDirectory}
            onClose={() => setMember(null)}
          />
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 16 },
  topBar: { flexDirection: "row", alignItems: "center", gap: 4 },
  headerTitle: { flex: 1 },
  identity: { alignItems: "center", gap: 4, paddingTop: 2 },
  identityMeta: { textAlign: "center" },
  actions: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 30,
    paddingVertical: 2,
  },
  action: { alignItems: "center", gap: 6, width: 74 },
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
  memberMenu: { paddingLeft: 56 },
  adminBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.highlight,
  },
  section: { gap: 5 },
  callRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    alignSelf: "flex-start",
    paddingVertical: 6,
    paddingRight: 10,
  },
  adminDanger: { paddingTop: 6 },
  inline: { flexDirection: "row", alignItems: "center", gap: 7 },
  inlineWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    flexWrap: "wrap",
  },
  labels: { gap: 4 },
  editor: { gap: 4 },
  field: {
    minHeight: 40,
    borderBottomWidth: 1,
    borderBottomColor: colors.edge,
    color: colors.ink,
    fontSize: 15,
    paddingVertical: 8,
  },
  fieldMultiline: { minHeight: 72, textAlignVertical: "top" },
});
