"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type {
  Chat,
  ChatParticipant,
  NotificationLevel,
  Reminder,
} from "@ppipac/contracts";

import { useAuth } from "@/components/providers";
import { Avatar } from "@/components/avatar";
import { useRealtime } from "@/components/realtime-provider";
import { SourceBadge } from "@/components/source-badge";
import { ConnectionState } from "@/components/connection-state";
import { NotificationLevelPicker } from "@/components/notification-level-picker";
import { ScheduleMenu } from "@/components/schedule-menu";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { useOptionalToast } from "@/components/ui/toast";
import { UnsentWarning } from "@/components/unsent-warning";
import {
  ArchiveIcon,
  BellIcon,
  BellOffIcon,
  ClockIcon,
  DoubleCheckIcon,
  DownloadIcon,
  LockIcon,
  PencilIcon,
  PinIcon,
  ShareIcon,
  StarIcon,
  UnlockIcon,
} from "@/components/ui/icons";
import {
  CopyIcon,
  DetailActionCircle,
  DetailCloseButton,
  DetailNotice,
  DetailRow,
  DetailSection,
  DetailSwitchRow,
  InlineEditor,
  LogoutIcon,
  PhoneIcon,
  ServerIcon,
  UserIcon,
} from "@/components/details-ui";
import {
  groupAdminRole,
  groupApi,
  groupSelfIds,
  hasGroupApi,
  dialablePhone,
  digitsOnly,
  isGroupAdminRole,
  peerPhone,
  validPhone,
  whatsappCallPhone,
  type ChatGroupSettingsPatch,
  type ChatGroupState,
  type GroupMemberAction,
} from "@/components/details-api";
import { MemberSheet } from "@/components/details-member-sheet";
import { MembersTab } from "@/components/details-members";
import { MediaTab } from "@/components/details-media";
import type {
  BridgeAccount,
  Capabilities,
  ChatActionPatch,
  ChatSource,
} from "@/lib/beta";
import { chatFlags, isMockAccount } from "@/lib/beta";
import { api, isApiError } from "@/lib/api";
import { accountStatusLabel } from "@/lib/account-form";
import {
  CAPABILITY_KEYS,
  CAPABILITY_LABELS,
  SOURCE_LABELS,
  capabilityLimitations,
} from "@/lib/capabilities";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import {
  chatSource,
  formatFullTimestamp,
  formatPhone,
} from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  effectiveNotificationLevel,
  notificationLevelLabelKey,
} from "@/lib/notification-level";
import { formatDueTime, isSnoozed } from "@/lib/scheduling";
import {
  buildChatSharePayload,
  buildContactSharePayload,
  shareOrCopy,
  shareToastKey,
  type ShareStatus,
} from "@/lib/share";
import { whatsappUiState } from "@/lib/whatsapp-status";

interface DetailsDrawerProps {
  chat: Chat;
  open: boolean;
  onClose: () => void;
  onLock: () => Promise<void>;
  onManageSources: () => void;
  source: ChatSource;
  account: BridgeAccount | null;
  capabilities: Capabilities;
  onUpdateChat?: (patch: ChatActionPatch) => Promise<void>;
  onSetNotificationLevel?: (
    chat: Chat,
    level: NotificationLevel,
  ) => Promise<void>;
  onExport?: () => void;
  onSnooze?: (chat: Chat, until: Date) => Promise<void>;
  onUnsnooze?: (chat: Chat) => Promise<void>;
}

type DetailsTab = "members" | "info" | "media";

const KIND_LABEL: Record<Chat["kind"], string> = {
  direct: "Direct conversation",
  group: "Group conversation",
  channel: "Channel",
  unknown: "Conversation",
};

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Mark the siblings of the narrow sheet inert while it is modal. */
function inertSheetBackground(element: HTMLElement): () => void {
  const changed: HTMLElement[] = [];
  let current: HTMLElement | null = element;
  while (current) {
    const parent: HTMLElement | null = current.parentElement;
    if (!parent || parent === document.body) break;
    for (const child of Array.from(parent.children)) {
      if (child === current || !(child instanceof HTMLElement)) continue;
      if (child.tagName === "SCRIPT" || child.tagName === "STYLE") continue;
      if (child.getAttribute("aria-label") === "Notifications") continue;
      if (child.getAttribute("aria-hidden") === "true") continue;
      if (child.hasAttribute("inert")) continue;
      child.setAttribute("inert", "");
      changed.push(child);
    }
    current = parent;
  }
  return () => {
    for (const node of changed) node.removeAttribute("inert");
  };
}

function describeError(cause: unknown): string {
  if (isApiError(cause)) return cause.displayMessage;
  if (cause instanceof Error && cause.message) return cause.message;
  return "The request failed.";
}

export function DetailsDrawer({
  chat,
  open,
  onClose,
  onLock,
  onManageSources,
  source,
  account,
  capabilities,
  onUpdateChat,
  onSetNotificationLevel,
  onExport,
  onSnooze,
  onUnsnooze,
}: DetailsDrawerProps) {
  const { user, locked, storageMode, logout } = useAuth();
  const { bridgeStatus } = useRealtime();
  const { t } = useI18n();
  const toast = useOptionalToast();
  const router = useRouter();
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [chatPending, setChatPending] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [notifBusy, setNotifBusy] = useState(false);
  const [notifError, setNotifError] = useState<string | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [remindersLoading, setRemindersLoading] = useState(false);
  const [remindersError, setRemindersError] = useState<string | null>(null);
  const [reminderBusy, setReminderBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<DetailsTab>(chat.kind === "group" ? "members" : "info");
  const [participants, setParticipants] = useState<ChatParticipant[]>([]);
  const [participantsLoading, setParticipantsLoading] = useState(false);
  const [participantsError, setParticipantsError] = useState<string | null>(null);
  const [participantsReload, setParticipantsReload] = useState(0);
  const [memberSelected, setMemberSelected] = useState<ChatParticipant | null>(
    null,
  );
  const [labelDraft, setLabelDraft] = useState<string | null>(null);
  const [markingRead, setMarkingRead] = useState(false);
  const [readLocally, setReadLocally] = useState(false);
  const [contactNotice, setContactNotice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);
  const [isDesktop, setIsDesktop] = useState(false);
  const [group, setGroup] = useState<ChatGroupState | null>(null);
  const [groupLoading, setGroupLoading] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [groupBusy, setGroupBusy] = useState<string | null>(null);
  const [groupReload, setGroupReload] = useState(0);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(
    null,
  );
  const [addOpen, setAddOpen] = useState(false);
  const [addTarget, setAddTarget] = useState("");
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const restoreRef = useRef<HTMLElement | null>(null);
  const asideRef = useRef<HTMLElement>(null);
  const groupApiAvailable = useMemo(() => hasGroupApi(), []);
  const flags = chatFlags(chat);
  const limitations = capabilityLimitations(capabilities);
  const available = CAPABILITY_KEYS.filter((key) => capabilities[key]);
  const isGroup = chat.kind === "group";
  const notificationLevel = effectiveNotificationLevel(chat, Date.now());

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(min-width: 1280px)");
    const update = () => setIsDesktop(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!open) return;
    restoreRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const aside = asideRef.current;
    const onKeyDown = (event: KeyboardEvent) => {
      const otherModal = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="dialog"][aria-modal="true"]',
        ),
      ).find((node) => node !== aside);
      if (event.key === "Escape") {
        // A modal confirmation, member sheet or photo lightbox on top owns Escape.
        if (otherModal) return;
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || isDesktop || !aside || otherModal) return;
      const nodes = Array.from(
        aside.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((node) => node.offsetParent !== null);
      if (nodes.length === 0) {
        event.preventDefault();
        aside.focus();
        return;
      }
      const firstNode = nodes[0];
      const lastNode = nodes.at(-1);
      if (!firstNode || !lastNode) return;
      const active = document.activeElement;
      if (
        event.shiftKey &&
        (active === firstNode || !aside.contains(active))
      ) {
        event.preventDefault();
        lastNode.focus();
      } else if (
        !event.shiftKey &&
        (active === lastNode || !aside.contains(active))
      ) {
        event.preventDefault();
        firstNode.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    let releaseInert: (() => void) | null = null;
    if (!isDesktop && aside) {
      aside.focus();
      releaseInert = inertSheetBackground(aside);
    }
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      releaseInert?.();
      if (restoreRef.current?.isConnected) restoreRef.current.focus();
    };
  }, [open, isDesktop]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setParticipants([]);
    setParticipantsError(null);
    setParticipantsLoading(true);
    api
      .listChatParticipants(chat.id)
      .then((list) => {
        if (active) setParticipants(list);
      })
      .catch((cause: unknown) => {
        if (active) setParticipantsError(describeError(cause));
      })
      .finally(() => {
        if (active) setParticipantsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, chat.id, participantsReload]);

  useEffect(() => {
    if (!open) return;
    setLabelDraft(null);
    setTab(chat.kind === "group" ? "members" : "info");
    setMemberSelected(null);
    setNotifOpen(false);
    setSnoozeOpen(false);
    setNameDraft(null);
    setDescriptionDraft(null);
    setAddOpen(false);
    setAddTarget("");
    setGroupError(null);
    setGroup(null);
    setLeaveOpen(false);
    setMarkingRead(false);
    setReadLocally(false);
    setContactNotice(null);
    setChatError(null);
  }, [chat.id, open, chat.kind]);

  useEffect(() => {
    if (!open || !isGroup || !groupApiAvailable) {
      setGroup(null);
      setGroupLoading(false);
      return;
    }
    let active = true;
    setGroupLoading(true);
    setGroupError(null);
    groupApi
      .fetchGroup(chat.id)
      .then((next) => {
        if (active) setGroup(next);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        // A normal member gets 403 here, which simply means "not an admin";
        // an older server answers 404/405/501.
        const status = isApiError(cause) ? cause.status : 0;
        if (![403, 404, 405, 501].includes(status)) {
          setGroupError(describeError(cause));
        }
      })
      .finally(() => {
        if (active) setGroupLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, chat.id, isGroup, groupApiAvailable, groupReload]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setRemindersLoading(true);
    setRemindersError(null);
    api
      .listReminders(true)
      .then((items) => {
        if (active) setReminders(items.filter((item) => item.chat_id === chat.id));
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setRemindersError(
          isApiError(cause) && [404, 405, 501].includes(cause.status)
            ? "This server does not support reminders."
            : cause instanceof Error
              ? cause.message
              : "Reminders could not load.",
        );
      })
      .finally(() => {
        if (active) setRemindersLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, chat.id]);

  async function updateReminder(
    reminder: Reminder,
    patch: { done?: boolean },
  ) {
    setReminderBusy(reminder.id);
    setRemindersError(null);
    try {
      const next = await api.updateReminder(reminder.id, patch);
      setReminders((current) =>
        current.map((item) => (item.id === next.id ? next : item)),
      );
    } catch (cause) {
      setRemindersError(
        cause instanceof Error ? cause.message : "The reminder was not changed.",
      );
    } finally {
      setReminderBusy(null);
    }
  }

  async function deleteReminder(reminder: Reminder) {
    setReminders((current) => current.filter((item) => item.id !== reminder.id));
    setReminderBusy(reminder.id);
    setRemindersError(null);
    try {
      await api.deleteReminder(reminder.id);
    } catch (cause) {
      setRemindersError(
        cause instanceof Error ? cause.message : "The reminder was not deleted.",
      );
      setReminders((current) =>
        current.some((item) => item.id === reminder.id)
          ? current
          : [...current, reminder],
      );
    } finally {
      setReminderBusy(null);
    }
  }

  const bridgeUi = whatsappUiState(bridgeStatus);
  const legacyBridgeLabel =
    bridgeUi === "connected"
      ? bridgeStatus?.phone_number
        ? `Connected · ${bridgeStatus.phone_number}`
        : "Connected"
      : bridgeUi === "reconnecting"
        ? bridgeStatus?.phone_number
          ? `Reconnecting… · ${bridgeStatus.phone_number}`
          : "Reconnecting…"
        : bridgeUi === "pairing"
          ? "Pairing"
          : bridgeUi === "error"
            ? "Bridge error"
            : "Disconnected";

  async function updateChat(
    patch: ChatActionPatch,
    label: string,
  ): Promise<boolean> {
    if (!onUpdateChat) return false;
    setChatPending(label);
    setChatError(null);
    try {
      await onUpdateChat(patch);
      return true;
    } catch (cause) {
      setChatError(
        cause instanceof Error ? cause.message : "The conversation was not changed.",
      );
      return false;
    } finally {
      setChatPending(null);
    }
  }

  async function chooseNotificationLevel(level: NotificationLevel) {
    if (!onSetNotificationLevel || notifBusy) return;
    setNotifBusy(true);
    setNotifError(null);
    try {
      await onSetNotificationLevel(chat, level);
      setNotifOpen(false);
    } catch (cause) {
      setNotifError(
        cause instanceof Error
          ? cause.message
          : "The notification level was not changed.",
      );
    } finally {
      setNotifBusy(false);
    }
  }

  async function markAsRead() {
    if (markingRead || readLocally) return;
    setMarkingRead(true);
    setChatError(null);
    try {
      await api.markRead(chat.id);
      setReadLocally(true);
    } catch (cause) {
      setChatError(describeError(cause));
    } finally {
      setMarkingRead(false);
    }
  }

  async function saveLabels() {
    if (labelDraft === null) return;
    const labels = labelDraft
      .split(",")
      .map((label) => label.trim())
      .filter(Boolean);
    const ok = await updateChat({ labels }, "labels");
    if (ok) setLabelDraft(null);
  }

  async function pickSnooze(at: Date) {
    if (!onSnooze) return;
    setChatError(null);
    try {
      await onSnooze(chat, at);
      setSnoozeOpen(false);
    } catch (cause) {
      setChatError(describeError(cause));
    }
  }

  async function pickUnsnooze() {
    if (!onUnsnooze) return;
    setChatError(null);
    try {
      await onUnsnooze(chat);
    } catch (cause) {
      setChatError(describeError(cause));
    }
  }

  const selfIds = useMemo(() => {
    const ids = new Set<string>();
    for (const raw of [account?.remote_account_id, bridgeStatus?.phone_number]) {
      for (const id of groupSelfIds(raw)) ids.add(id);
    }
    return [...ids];
  }, [account?.remote_account_id, bridgeStatus?.phone_number]);
  const roster = group?.participants?.length ? group.participants : participants;
  const selfRole = groupAdminRole(roster, selfIds);
  const isAdmin = Boolean(
    isGroup &&
      (isGroupAdminRole(selfRole) || isGroupAdminRole(group?.viewer_admin ?? null)),
  );
  const selfPhone =
    validPhone(bridgeStatus?.phone_number) ??
    validPhone(account?.remote_account_id) ??
    null;
  const directPhone = isGroup
    ? null
    : peerPhone(chat, participants, selfPhone);
  const formattedPhone = directPhone ? formatPhone(directPhone) : null;
  const callablePhone = isGroup
    ? null
    : whatsappCallPhone(chat, participants, selfPhone);

  async function runGroupAction(
    key: string,
    action: () => Promise<ChatGroupState | void>,
  ): Promise<boolean> {
    if (groupBusy !== null) return false;
    setGroupBusy(key);
    setGroupError(null);
    try {
      const next = await action();
      if (next) setGroup(next);
      setParticipantsReload((value) => value + 1);
      setGroupReload((value) => value + 1);
      return true;
    } catch (cause) {
      setGroupError(describeError(cause));
      return false;
    } finally {
      setGroupBusy(null);
    }
  }

  async function saveSubject() {
    if (nameDraft === null) return;
    const subject = nameDraft.trim();
    if (subject.length === 0) {
      setGroupError("A group name cannot be empty.");
      return;
    }
    const ok = await runGroupAction("subject", () =>
      groupApi.updateSubject(chat.id, subject),
    );
    if (ok) setNameDraft(null);
  }

  async function saveDescription() {
    if (descriptionDraft === null) return;
    const ok = await runGroupAction("description", () =>
      groupApi.updateDescription(chat.id, descriptionDraft.trim()),
    );
    if (ok) setDescriptionDraft(null);
  }

  async function addMember() {
    const target = addTarget.trim();
    if (!/^\+?[\d\s()-]{6,}$/.test(target)) {
      setGroupError("Enter a phone number with the country code.");
      return;
    }
    const ok = await runGroupAction("add", () =>
      groupApi.updateParticipants(chat.id, "add", [target]),
    );
    if (ok) {
      setAddTarget("");
      setAddOpen(false);
    }
  }

  function toggleGroupSetting(
    key: "announcement" | "locked" | "approval_required",
    value: boolean,
  ) {
    const patch: ChatGroupSettingsPatch =
      key === "announcement"
        ? { announcement: value }
        : key === "locked"
          ? { locked: value }
          : { approval_required: value };
    void runGroupAction(key, () => groupApi.updateSettings(chat.id, patch));
  }

  async function memberAction(
    participant: ChatParticipant,
    action: GroupMemberAction,
  ): Promise<void> {
    await runGroupAction(`${action}:${participant.id}`, () =>
      groupApi.updateParticipants(chat.id, action, [participant.id]),
    );
  }

  async function confirmLeave() {
    setGroupError(null);
    try {
      await groupApi.leave(chat.id);
      setLeaveOpen(false);
      onClose();
    } catch (cause) {
      setLeaveOpen(false);
      setGroupError(describeError(cause));
    }
  }

  function callNumber(phone: string) {
    const digits = dialablePhone(phone);
    if (!digits) return;
    const href =
      chat.source === "whatsapp"
        ? `https://wa.me/${digits}`
        : `tel:${digits}`;
    const anchor = document.createElement("a");
    anchor.href = href;
    if (chat.source === "whatsapp") {
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
    }
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  async function copyContact(value: string, label: string) {
    setContactNotice(null);
    try {
      await navigator.clipboard.writeText(value);
      setContactNotice({ tone: "ok", text: label });
    } catch {
      setContactNotice({
        tone: "error",
        text: "The browser did not allow copying.",
      });
    }
  }

  function notifyShare(result: ShareStatus) {
    const key = shareToastKey(result);
    if (!key) return;
    toast?.pushToast({
      message: t(key),
      tone: result === "copied" ? "success" : "error",
    });
  }

  async function shareChat() {
    const result = await shareOrCopy(
      buildChatSharePayload({
        chatId: chat.id,
        title: chat.title,
        preview: chat.last_message_preview,
      }),
    );
    notifyShare(result);
  }

  async function shareContact() {
    const phone = directPhone ?? formattedPhone ?? null;
    const result = await shareOrCopy(
      buildContactSharePayload({
        name: chat.title,
        phone,
      }),
    );
    notifyShare(result);
  }

  function openMediaMessage(messageId: string) {
    onClose();
    router.push(`/app/chat/${encodeURIComponent(chat.id)}?message=${encodeURIComponent(messageId)}`);
  }

  const kindLabel = isGroup
    ? roster.length > 0
      ? `${KIND_LABEL[chat.kind]} · ${roster.length} members`
      : KIND_LABEL[chat.kind]
    : KIND_LABEL[chat.kind];
  const heroSubtitle = [
    kindLabel,
    SOURCE_LABELS[source] ?? source,
    account?.display_name,
    account
      ? accountStatusLabel(account.status)
      : source === "whatsapp"
        ? legacyBridgeLabel
        : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const tabs: Array<{ id: DetailsTab; label: string }> = [
    ...(isGroup
      ? [
          {
            id: "members" as const,
            label: roster.length > 0 ? `Members ${roster.length}` : "Members",
          },
        ]
      : []),
    { id: "info", label: "Info" },
    { id: "media", label: "Media" },
  ];
  const activeTab: DetailsTab = isGroup
    ? tab
    : tab === "media"
      ? "media"
      : "info";

  const snoozed = Boolean(chat.snoozed_until && isSnoozed(chat, Date.now()));
  const showUnreadAction = chat.unread_count > 0 && !readLocally;
  const memberTab: ReactNode = (
    <MembersTab
      chatId={chat.id}
      source={source}
      participants={roster}
      loading={participantsLoading || (groupLoading && roster.length === 0)}
      error={participantsError}
      selfIds={selfIds}
      selfRole={selfRole}
      busyId={groupBusy}
      onOpenMember={setMemberSelected}
      onMemberAction={
        isAdmin && groupApiAvailable ? memberAction : undefined
      }
      addControl={
        isAdmin && groupApiAvailable ? (
          addOpen ? (
            <InlineEditor
              value={addTarget}
              onChange={setAddTarget}
              onSave={() => void addMember()}
              onCancel={() => {
                setAddOpen(false);
                setAddTarget("");
              }}
              placeholder="+420 777 123 456"
              accessibilityLabel="Phone number of the member to add"
              disabled={groupBusy !== null}
            />
          ) : (
            <div className="yord-row-list">
              <DetailRow
                icon={<UserIcon />}
                title="Add member"
                onClick={() => setAddOpen(true)}
                disabled={groupBusy !== null}
              />
            </div>
          )
        ) : null
      }
    />
  );

  return (
    <>
      <aside
        ref={asideRef}
        id="conversation-details"
        aria-label="Conversation details"
        aria-labelledby="details-title"
        role={isDesktop ? "complementary" : "dialog"}
        aria-modal={isDesktop ? undefined : true}
        tabIndex={isDesktop ? undefined : -1}
        className="fixed inset-x-0 bottom-0 z-40 flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[var(--radius-sheet)] border-t border-rule bg-sheet text-ink shadow-[var(--shadow-sheet)] outline-none md:inset-x-auto md:inset-y-0 md:right-0 md:bottom-auto md:left-auto md:max-h-none md:w-[min(22rem,100vw)] md:rounded-none md:rounded-l-[var(--radius-sheet)] md:border-t-0 md:border-l md:bg-paper-raised md:shadow-none xl:static xl:z-auto xl:h-full xl:max-h-none xl:w-full xl:rounded-none xl:border-l-0 xl:bg-paper xl:shadow-none"
      >
        <div className="yord-sheet-grip md:hidden" aria-hidden="true" />
        <div className="flex shrink-0 items-center gap-1 border-b border-rule px-2 pt-0.5 pb-2 md:pt-2 xl:pt-2">
          <DetailCloseButton onClick={onClose} />
          <h2
            id="details-title"
            title={chat.title}
            className="yord-section min-w-0 flex-1 truncate"
          >
            {chat.title}
          </h2>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex flex-col items-center gap-1.5 px-5 pt-4 pb-2">
            <Avatar
              name={chat.title}
              chatId={chat.id}
              enabled={
                sourceHasProfilePhotos(source) || Boolean(chat.avatar_url)
              }
              size={96}
              eager
              viewable
            />
            <p className="max-w-full text-center text-micro leading-[0.95rem] text-moss">
              {heroSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-start justify-center gap-x-5 gap-y-2 px-5 py-2">
            <DetailActionCircle
              icon={
                notificationLevel === "none" ? (
                  <BellOffIcon className="h-[21px] w-[21px]" />
                ) : (
                  <BellIcon className="h-[21px] w-[21px]" />
                )
              }
              label={
                notificationLevel === "mentions"
                  ? "Mentions"
                  : notificationLevel === "none"
                    ? "Muted"
                    : "Notifications"
              }
              tone={notificationLevel === "all" ? "default" : "signal"}
              disabled={!onSetNotificationLevel}
              onClick={() => setNotifOpen(true)}
            />
            {!isGroup && directPhone ? (
              <DetailActionCircle
                icon={<PhoneIcon className="h-[21px] w-[21px]" />}
                label={chat.source === "whatsapp" ? "Call" : "Call"}
                onClick={() => callNumber(directPhone)}
              />
            ) : null}
            <DetailActionCircle
              icon={<ShareIcon className="h-[21px] w-[21px]" />}
              label={t("share.chat")}
              onClick={() => void shareChat()}
            />
            {onExport ? (
              <DetailActionCircle
                icon={<DownloadIcon className="h-[21px] w-[21px]" />}
                label="Export"
                onClick={onExport}
              />
            ) : null}
          </div>

          <div
            role="tablist"
            aria-label="Conversation details tabs"
            className="sticky top-0 z-10 flex gap-[26px] overflow-x-auto border-b border-rule bg-sheet px-5 md:bg-paper-raised xl:bg-paper"
          >
            {tabs.map((entry) => {
              const active = activeTab === entry.id;
              return (
                <button
                  key={entry.id}
                  id={`details-tab-${entry.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={active ? `details-panel-${entry.id}` : undefined}
                  onClick={() => setTab(entry.id)}
                  className="relative min-h-11 shrink-0 pt-2 pb-2 text-ui transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] md:focus-visible:ring-offset-[var(--color-paper-raised)] xl:focus-visible:ring-offset-paper"
                >
                  <span
                    className={`block text-[0.9375rem] leading-[1.35] ${
                      active ? "font-semibold text-ink" : "text-moss"
                    }`}
                  >
                    {entry.label}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`absolute inset-x-0 bottom-0 h-[3px] rounded-full ${
                      active ? "bg-signal" : "bg-transparent"
                    }`}
                  />
                </button>
              );
            })}
          </div>

          <div className="px-5 pt-4 pb-[calc(1.5rem+var(--safe-bottom))] xl:pb-6">
            {activeTab === "members" ? (
              <div
                id="details-panel-members"
                role="tabpanel"
                aria-labelledby="details-tab-members"
              >
                {groupError ? (
                  <div className="mb-3">
                    <DetailNotice tone="danger" role="alert">
                      {groupError}
                    </DetailNotice>
                  </div>
                ) : null}
                {memberTab}
              </div>
            ) : activeTab === "media" ? (
              <div
                id="details-panel-media"
                role="tabpanel"
                aria-labelledby="details-tab-media"
              >
                <MediaTab
                  chatId={chat.id}
                  participants={participants}
                  onOpenMessage={openMediaMessage}
                />
              </div>
            ) : (
              <div
                id="details-panel-info"
                role="tabpanel"
                aria-labelledby="details-tab-info"
                className="space-y-5"
              >
                {groupError ? (
                  <DetailNotice tone="danger" role="alert">
                    {groupError}
                  </DetailNotice>
                ) : null}

                {isGroup && isAdmin && groupApiAvailable ? (
                  <DetailSection title="Admin">
                    {groupLoading && !group ? (
                      <p className="yord-meta px-2">Loading group settings…</p>
                    ) : null}
                    {nameDraft !== null ? (
                      <InlineEditor
                        value={nameDraft}
                        onChange={setNameDraft}
                        onSave={() => void saveSubject()}
                        onCancel={() => setNameDraft(null)}
                        placeholder="Group name"
                        accessibilityLabel="Group name"
                        disabled={groupBusy !== null}
                      />
                    ) : (
                      <div className="yord-row-list">
                        <DetailRow
                          icon={<PencilIcon />}
                          title="Group name"
                          value={group?.subject ?? chat.title}
                          disabled={!group || groupBusy !== null}
                          onClick={() =>
                            setNameDraft(group?.subject ?? chat.title)
                          }
                        />
                        {descriptionDraft === null ? (
                          <DetailRow
                            icon={<PencilIcon />}
                            title="Description"
                            value={group?.description?.trim() || "Add one"}
                            disabled={!group || groupBusy !== null}
                            onClick={() =>
                              setDescriptionDraft(group?.description ?? "")
                            }
                          />
                        ) : null}
                        <DetailSwitchRow
                          icon={<BellOffIcon />}
                          label="Announcement only"
                          hint="Only admins can send messages"
                          checked={group?.announce === true}
                          disabled={!group || groupBusy !== null}
                          onChange={(next) =>
                            toggleGroupSetting("announcement", next)
                          }
                        />
                        <DetailSwitchRow
                          icon={<LockIcon />}
                          label="Locked group"
                          hint="Only admins can change name, photo and description"
                          checked={group?.locked === true}
                          disabled={!group || groupBusy !== null}
                          onChange={(next) =>
                            toggleGroupSetting("locked", next)
                          }
                        />
                        <DetailSwitchRow
                          icon={<UserIcon />}
                          label="Approve new members"
                          hint="An admin accepts each join request"
                          checked={group?.approval_required === true}
                          disabled={!group || groupBusy !== null}
                          onChange={(next) =>
                            toggleGroupSetting("approval_required", next)
                          }
                        />
                      </div>
                    )}
                    {descriptionDraft !== null ? (
                      <InlineEditor
                        value={descriptionDraft}
                        onChange={setDescriptionDraft}
                        onSave={() => void saveDescription()}
                        onCancel={() => setDescriptionDraft(null)}
                        placeholder="What is this group for?"
                        accessibilityLabel="Group description"
                        multiline
                        disabled={groupBusy !== null}
                      />
                    ) : null}
                  </DetailSection>
                ) : null}

                {!isGroup ? (
                  <DetailSection title="Contact">
                    {formattedPhone ? (
                      <div className="yord-row-list">
                        <DetailRow
                          icon={<CopyIcon />}
                          title="Copy phone number"
                          subtitle={formattedPhone}
                          onClick={() =>
                            void copyContact(
                              digitsOnly(directPhone ?? formattedPhone),
                              "Phone number copied.",
                            )
                          }
                        />
                        {directPhone ? (
                          <DetailRow
                            icon={<PhoneIcon />}
                            title={
                              chat.source === "whatsapp"
                                ? "Call on WhatsApp"
                                : "Call"
                            }
                            subtitle={
                              callablePhone
                                ? formattedPhone
                                : `${formattedPhone} · opens your phone app`
                            }
                            onClick={() => callNumber(directPhone)}
                          />
                        ) : null}
                        <DetailRow
                          icon={<ShareIcon />}
                          title={t("share.contact")}
                          subtitle={formattedPhone}
                          onClick={() => void shareContact()}
                        />
                      </div>
                    ) : (
                      <>
                        <div className="yord-row-list">
                          <DetailRow
                            icon={<ShareIcon />}
                            title={t("share.contact")}
                            subtitle={chat.title}
                            onClick={() => void shareContact()}
                          />
                        </div>
                        <p className="yord-meta px-2">
                          No phone number on this contact.
                        </p>
                      </>
                    )}
                    {contactNotice ? (
                      contactNotice.tone === "ok" ? (
                        <p role="status" className="text-meta text-signal">
                          {contactNotice.text}
                        </p>
                      ) : (
                        <DetailNotice tone="danger" role="alert">
                          {contactNotice.text}
                        </DetailNotice>
                      )
                    ) : null}
                  </DetailSection>
                ) : null}

                <DetailSection title="This conversation">
                  <dl className="space-y-1.5 px-2 text-meta">
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-moss">Source</dt>
                      <dd className="text-right text-ink">
                        <SourceBadge source={source} />
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-moss">Account</dt>
                      <dd
                        className="max-w-[11rem] truncate text-right text-ink"
                        title={account?.display_name ?? undefined}
                      >
                        {account
                          ? `${account.display_name}${isMockAccount(account) ? " · mock" : ""}`
                          : "Legacy WhatsApp bridge"}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-moss">Bridge</dt>
                      <dd className="text-right">
                        {account ? (
                          <ConnectionState
                            status={account.status}
                            mock={isMockAccount(account)}
                          />
                        ) : (
                          <span
                            className="text-ink"
                            title={legacyBridgeLabel}
                          >
                            {legacyBridgeLabel}
                          </span>
                        )}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-moss">Last activity</dt>
                      <dd className="text-right text-ink">
                        {chat.last_message_at
                          ? formatFullTimestamp(chat.last_message_at)
                          : "No messages yet"}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-moss">Unread</dt>
                      <dd className="text-right text-ink">
                        {chat.unread_count}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-moss">Snoozed</dt>
                      <dd className="text-right text-ink">
                        {snoozed && chat.snoozed_until
                          ? `Until ${formatDueTime(chat.snoozed_until)}`
                          : "No"}
                      </dd>
                    </div>
                  </dl>
                </DetailSection>

                <DetailSection title="Conversation controls">
                  <div className="yord-row-list">
                    <DetailRow
                      icon={
                        notificationLevel === "none" ? (
                          <BellOffIcon />
                        ) : (
                          <BellIcon />
                        )
                      }
                      title="Notifications"
                      value={t(notificationLevelLabelKey(notificationLevel))}
                      disabled={!onSetNotificationLevel}
                      ariaHaspopup="dialog"
                      onClick={() => setNotifOpen(true)}
                    />
                    <DetailRow
                      icon={<StarIcon fill={flags.starred ? "currentColor" : "none"} />}
                      title={flags.starred ? "Unstar" : "Star"}
                      value={flags.starred ? "Starred" : undefined}
                      disabled={!onUpdateChat || chatPending !== null}
                      onClick={() =>
                        void updateChat({ starred: !flags.starred }, "star")
                      }
                    />
                    <DetailRow
                      icon={<PinIcon />}
                      title={flags.pinned ? "Unpin" : "Pin"}
                      value={flags.pinned ? "Pinned" : undefined}
                      disabled={!onUpdateChat || chatPending !== null}
                      onClick={() =>
                        void updateChat({ pinned: !flags.pinned }, "pin")
                      }
                    />
                    <DetailRow
                      icon={<ArchiveIcon />}
                      title={chat.archived ? "Unarchive" : "Archive"}
                      value={chat.archived ? "Archived" : undefined}
                      disabled={!onUpdateChat || chatPending !== null}
                      onClick={() =>
                        void updateChat(
                          { archived: !chat.archived },
                          "archive",
                        )
                      }
                    />
                    {onSnooze || onUnsnooze ? (
                      <div className="relative">
                        <DetailRow
                          icon={<ClockIcon />}
                          title={snoozed ? "Unsnooze" : "Snooze"}
                          value={
                            snoozed && chat.snoozed_until
                              ? `Until ${formatDueTime(chat.snoozed_until)}`
                              : undefined
                          }
                          disabled={snoozed ? !onUnsnooze : !onSnooze}
                          ariaExpanded={snoozeOpen}
                          ariaHaspopup={snoozed ? undefined : "dialog"}
                          onClick={() => {
                            if (snoozed) {
                              void pickUnsnooze();
                            } else {
                              setSnoozeOpen((value) => !value);
                            }
                          }}
                        />
                        {onSnooze ? (
                          <ScheduleMenu
                            open={snoozeOpen}
                            onClose={() => setSnoozeOpen(false)}
                            label="Snooze conversation"
                            align="left"
                            onPick={(at) => pickSnooze(at)}
                          />
                        ) : null}
                      </div>
                    ) : null}
                    {showUnreadAction ? (
                      <DetailRow
                        icon={<DoubleCheckIcon />}
                        title={markingRead ? "Marking as read…" : "Mark as read"}
                        disabled={markingRead}
                        onClick={() => void markAsRead()}
                      />
                    ) : null}
                  </div>
                  {labelDraft !== null ? (
                    <InlineEditor
                      value={labelDraft}
                      onChange={setLabelDraft}
                      placeholder="work, family, beta"
                      accessibilityLabel="Labels, comma separated"
                      onSave={() => void saveLabels()}
                      onCancel={() => setLabelDraft(null)}
                      disabled={!onUpdateChat || chatPending !== null}
                    />
                  ) : (
                    <div className="yord-row-list">
                      <DetailRow
                        icon={<PencilIcon />}
                        title="Labels"
                        value={
                          flags.labels.length > 0
                            ? flags.labels.join(", ")
                            : "No labels"
                        }
                        disabled={!onUpdateChat || chatPending !== null}
                        onClick={() => setLabelDraft(flags.labels.join(", "))}
                      />
                    </div>
                  )}
                  {onExport ? (
                    <div className="yord-row-list">
                      <DetailRow
                        icon={<DownloadIcon />}
                        title="Export loaded chat"
                        subtitle="Includes messages loaded in this tab"
                        onClick={onExport}
                      />
                    </div>
                  ) : null}
                  {chatError ? (
                    <DetailNotice tone="danger" role="alert">
                      {chatError}
                    </DetailNotice>
                  ) : null}
                  <p className="yord-meta px-2">
                    Pin, notifications, and archive are stored by the server
                    when it exposes conversation settings.
                  </p>
                </DetailSection>

                <DetailSection title="Source">
                  {account?.last_error ? (
                    <DetailNotice tone="danger">
                      {account.last_error}
                    </DetailNotice>
                  ) : null}
                  <div className="yord-row-list">
                    <DetailRow
                      icon={<ServerIcon />}
                      title="Manage sources and accounts"
                      onClick={onManageSources}
                    />
                  </div>
                </DetailSection>

                <DetailSection
                  title="Reminders"
                  action={
                    reminders.length > 0 ? (
                      <span className="text-micro text-moss">
                        {reminders.filter((item) => !item.done_at).length} open
                      </span>
                    ) : null
                  }
                >
                  <p className="yord-meta px-2">
                    Reminders are local to your server and only fire an in-app
                    notice. Add one from any message menu.
                  </p>
                  {remindersLoading ? (
                    <p
                      className="yord-meta px-2"
                      aria-live="polite"
                    >
                      Loading reminders…
                    </p>
                  ) : reminders.length === 0 ? (
                    <p className="yord-meta px-2">
                      No reminders in this chat.
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {reminders.map((reminder) => (
                        <li
                          key={reminder.id}
                          className="flex min-h-14 items-start justify-between gap-2 rounded-[var(--radius-control)] px-2 py-2"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-ui text-ink">
                              {reminder.note ?? "Message reminder"}
                            </span>
                            <span className="block text-micro text-moss">
                              {reminder.done_at
                                ? `Done ${formatDueTime(reminder.done_at)}`
                                : formatDueTime(reminder.due_at)}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              disabled={reminderBusy !== null}
                              onClick={() =>
                                void updateReminder(reminder, {
                                  done: !reminder.done_at,
                                })
                              }
                              className="inline-flex min-h-11 items-center rounded-xl px-2.5 text-ui font-medium text-signal transition-colors hover:bg-paper-sunk disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] xl:focus-visible:ring-offset-paper"
                            >
                              {reminder.done_at ? "Reopen" : "Done"}
                            </button>
                            <button
                              type="button"
                              disabled={reminderBusy !== null}
                              onClick={() => void deleteReminder(reminder)}
                              className="inline-flex min-h-11 items-center rounded-xl px-2.5 text-ui font-medium text-moss transition-colors hover:bg-paper-sunk hover:text-ink disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] xl:focus-visible:ring-offset-paper"
                            >
                              Delete
                            </button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {remindersError ? (
                    <DetailNotice tone="danger" role="alert">
                      {remindersError}
                    </DetailNotice>
                  ) : null}
                </DetailSection>

                <DetailSection title="Vault">
                  <div className="yord-row-list">
                    <div className="yord-row min-h-14 justify-start gap-3 px-2">
                      <span className="yord-row-icon h-6 w-6 [&_svg]:h-[21px] [&_svg]:w-[21px]">
                        {locked ? <LockIcon /> : <UnlockIcon />}
                      </span>
                      <span className="yord-row-copy flex-1">
                        <span className="yord-row-title">
                          {storageMode === "plain"
                            ? "Plain storage"
                            : locked
                              ? "Encrypted · locked"
                              : "Encrypted · unlocked"}
                        </span>
                      </span>
                    </div>
                    {!locked && storageMode === "encrypted" ? (
                      <DetailRow
                        icon={<LockIcon />}
                        title="Lock now"
                        onClick={() => void onLock()}
                      />
                    ) : null}
                  </div>
                  <p className="yord-meta px-2">
                    {storageMode === "plain"
                      ? "Messages are stored without encryption. Anyone with access to the server files can read them."
                      : locked
                        ? "Content is unreadable until you unlock. The server holds no key while locked."
                        : "The server holds the key in memory while unlocked so it can sync messages. It drops the key after the idle timeout or when you lock."}
                  </p>
                </DetailSection>

                <DetailSection title="What this source supports">
                  <p className="yord-meta px-2">
                    {available.map((key) => CAPABILITY_LABELS[key]).join(", ")}
                  </p>
                  {limitations.length > 0 ? (
                    <p className="yord-meta px-2">
                      <span className="font-medium text-ink">Unavailable: </span>
                      {limitations.join(", ")}.
                    </p>
                  ) : null}
                  {source === "whatsapp" ? (
                    <p className="yord-meta px-2">
                      Status updates and call audio are not exposed by the beta
                      bridge. A call appears only as a log entry when WhatsApp
                      reports one. Disappearing-message timers are shown when
                      the bridge sends them.
                    </p>
                  ) : null}
                </DetailSection>

                <DetailSection title="Applies to this conversation">
                  <ul className="list-disc space-y-1 pl-6 text-meta leading-[1.45] text-moss marker:text-moss">
                    <li>Deleting a message keeps an archived copy on your server.</li>
                    <li>View-once media is best effort; screenshots cannot be prevented.</li>
                    <li>
                      Messages sent through {chatSource(chat)} are still visible
                      to that network.
                    </li>
                    <li>System notices from the bridge are shown inline.</li>
                  </ul>
                  <p className="flex items-center gap-1.5 px-2 text-meta text-moss">
                    <BellOffIcon className="h-4 w-4 shrink-0" />
                    In-app notifications follow the conversation&apos;s
                    notification level and snooze.
                  </p>
                </DetailSection>

                <DetailSection
                  title={<span className="text-danger">Danger zone</span>}
                >
                  <p className="yord-meta px-2">
                    {t("auth.signOutKeeps")} Account deletion is not available
                    in this build.
                  </p>
                  <div className="yord-row-list">
                    {isGroup && groupApiAvailable ? (
                      <DetailRow
                        icon={<LogoutIcon />}
                        title="Leave group"
                        danger
                        disabled={groupBusy !== null}
                        onClick={() => setLeaveOpen(true)}
                      />
                    ) : null}
                    <DetailRow
                      icon={<LogoutIcon />}
                      title="Log out"
                      danger
                      onClick={() => setLogoutOpen(true)}
                    />
                  </div>
                  <Link
                    href="/app/sources"
                    onClick={onClose}
                    className="inline-flex min-h-11 items-center px-2 text-meta text-moss underline decoration-edge underline-offset-4 transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] xl:focus-visible:ring-offset-paper"
                  >
                    Manage connected sources
                  </Link>
                </DetailSection>
              </div>
            )}
          </div>
        </div>
      </aside>

      <Modal
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        title={t("notifications.title")}
        width="sm"
      >
        <NotificationLevelPicker
          chat={chat}
          busy={notifBusy}
          disabled={!onSetNotificationLevel}
          onSelect={(level) => void chooseNotificationLevel(level)}
        />
        {notifError ? (
          <p role="alert" className="mt-2 text-meta leading-5 text-danger">
            {notifError}
          </p>
        ) : null}
        <p className="mt-2 text-meta leading-5 text-moss">
          {t("notifications.levelMentionsHint")}.
        </p>
      </Modal>

      <MemberSheet
        chatId={chat.id}
        source={source}
        participant={memberSelected}
        onClose={() => setMemberSelected(null)}
        onCall={
          source === "whatsapp"
            ? (phone) => callNumber(phone)
            : null
        }
      />

      <ConfirmDialog
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        title="Leave this group?"
        description="You stop receiving its messages. An admin would have to add you back."
        confirmLabel="Leave"
        tone="danger"
        onConfirm={confirmLeave}
      />

      <ConfirmDialog
        open={logoutOpen}
        onClose={() => setLogoutOpen(false)}
        title="Log out?"
        description="This revokes the session token on the server and clears it from this tab."
        confirmLabel="Log out"
        tone="danger"
        onConfirm={async () => {
          await logout();
          router.replace("/login");
        }}
      >
        <UnsentWarning userId={user?.id} />
        <p className="text-sm leading-6 text-moss">
          Messages already sent stay on the server. The vault locks when the
          session ends. To return, sign in as {user?.username ?? "this account"},
          then unlock.
        </p>
      </ConfirmDialog>
    </>
  );
}
