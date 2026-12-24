"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Chat, NotificationLevel, Reminder } from "@ppipac/contracts";

import { useAuth } from "@/components/providers";
import { Avatar } from "@/components/avatar";
import { useRealtime } from "@/components/realtime-provider";
import { SourceBadge } from "@/components/source-badge";
import { ConnectionState } from "@/components/connection-state";
import { NotificationLevelPicker } from "@/components/notification-level-picker";
import { ScheduleMenu } from "@/components/schedule-menu";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import {
  ArchiveIcon,
  BellOffIcon,
  ClockIcon,
  CloseIcon,
  DownloadIcon,
  LockIcon,
  UnlockIcon,
} from "@/components/ui/icons";
import type {
  BridgeAccount,
  Capabilities,
  ChatActionPatch,
  ChatSource,
} from "@/lib/beta";
import { chatFlags, isMockAccount } from "@/lib/beta";
import { api, isApiError } from "@/lib/api";
import {
  CAPABILITY_KEYS,
  CAPABILITY_LABELS,
  capabilityLimitations,
} from "@/lib/capabilities";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import {
  chatSource,
  formatFullTimestamp,
} from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { formatDueTime, isSnoozed } from "@/lib/scheduling";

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

const KIND_LABEL: Record<Chat["kind"], string> = {
  direct: "Direct conversation",
  group: "Group conversation",
  channel: "Channel",
  unknown: "Conversation",
};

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
  const router = useRouter();
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [chatPending, setChatPending] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [notifBusy, setNotifBusy] = useState(false);
  const [notifError, setNotifError] = useState<string | null>(null);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [remindersLoading, setRemindersLoading] = useState(false);
  const [remindersError, setRemindersError] = useState<string | null>(null);
  const [reminderBusy, setReminderBusy] = useState<string | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const restoreRef = useRef<HTMLElement | null>(null);
  const flags = chatFlags(chat);
  const limitations = capabilityLimitations(capabilities);
  const available = CAPABILITY_KEYS.filter((key) => capabilities[key]);

  useEffect(() => {
    if (!open) return;
    restoreRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // A modal confirmation on top of the drawer owns Escape.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      restoreRef.current?.focus();
    };
  }, [open]);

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
    setReminderBusy(reminder.id);
    setRemindersError(null);
    try {
      await api.deleteReminder(reminder.id);
      setReminders((current) => current.filter((item) => item.id !== reminder.id));
    } catch (cause) {
      setRemindersError(
        cause instanceof Error ? cause.message : "The reminder was not deleted.",
      );
    } finally {
      setReminderBusy(null);
    }
  }

  const legacyBridgeLabel = bridgeStatus?.connected
    ? bridgeStatus.phone_number
      ? `Connected · ${bridgeStatus.phone_number}`
      : "Connected"
    : bridgeStatus?.state === "pairing"
      ? "Pairing"
      : bridgeStatus?.state === "error"
        ? "Bridge error"
        : "Disconnected";

  async function updateChat(patch: ChatActionPatch, label: string) {
    if (!onUpdateChat) return;
    setChatPending(label);
    setChatError(null);
    try {
      await onUpdateChat(patch);
    } catch (cause) {
      setChatError(
        cause instanceof Error ? cause.message : "The conversation was not changed.",
      );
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

  return (
    <>
      <aside
        id="conversation-details"
        aria-label="Conversation details"
        className="m3-sheet-right fixed inset-y-0 right-0 z-40 flex w-[min(22.5rem,100vw)] flex-col overflow-y-auto border-l border-outline-variant bg-surface-container-low max-xl:rounded-l-lg xl:static xl:z-auto xl:w-auto xl:rounded-none xl:bg-surface"
      >
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-outline-variant px-4">
          <h2 className="text-title-medium text-on-surface">Details</h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-10 w-10 place-items-center rounded-full text-on-surface-variant hover:text-on-surface max-md:h-12 max-md:w-12 xl:hidden"
            aria-label="Close details"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-6 px-4 py-5">
          <section>
            <div className="flex items-center gap-3">
              <Avatar
                name={chat.title}
                chatId={chat.id}
                enabled={sourceHasProfilePhotos(source) || Boolean(chat.avatar_url)}
                size={48}
                eager
              />
              <div className="min-w-0">
                <p className="truncate text-title-medium text-on-surface" title={chat.title}>
                  {chat.title}
                </p>
                <p className="text-label-small text-on-surface-variant">{KIND_LABEL[chat.kind]}</p>
              </div>
            </div>
            <dl className="mt-4 space-y-2 text-body-small">
              <div className="flex justify-between gap-3">
                <dt className="text-on-surface-variant">Source</dt>
                <dd className="text-right text-on-surface">
                  <SourceBadge source={source} />
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-on-surface-variant">Account</dt>
                <dd className="max-w-[11rem] truncate text-right text-on-surface" title={account?.display_name ?? undefined}>
                  {account
                    ? `${account.display_name}${isMockAccount(account) ? " · mock" : ""}`
                    : "Legacy WhatsApp bridge"}
                </dd>
              </div>
              {account ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-on-surface-variant">Bridge</dt>
                  <dd className="text-right">
                    <ConnectionState
                      status={account.status}
                      mock={isMockAccount(account)}
                    />
                  </dd>
                </div>
              ) : (
                <div className="flex justify-between gap-3">
                  <dt className="text-on-surface-variant">Bridge</dt>
                  <dd className="max-w-[11rem] truncate text-right text-on-surface" title={legacyBridgeLabel}>
                    {legacyBridgeLabel}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-on-surface-variant">Last activity</dt>
                <dd className="text-right text-on-surface">
                  {chat.last_message_at
                    ? formatFullTimestamp(chat.last_message_at)
                    : "No messages yet"}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-on-surface-variant">Unread</dt>
                <dd className="text-right text-on-surface">{chat.unread_count}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-on-surface-variant">Snoozed</dt>
                <dd className="text-right text-on-surface">
                  {chat.snoozed_until && isSnoozed(chat, Date.now())
                    ? `Until ${formatDueTime(chat.snoozed_until)}`
                    : "No"}
                </dd>
              </div>
              {flags.labels.length > 0 ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-on-surface-variant">Labels</dt>
                  <dd className="text-right text-on-surface">{flags.labels.join(", ")}</dd>
                </div>
              ) : null}
            </dl>
            {account?.last_error ? (
              <p className="mt-3 rounded-md bg-error-container px-4 py-3 text-body-small text-on-error-container">
                {account.last_error}
              </p>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              className="mt-3 w-full"
              onClick={onManageSources}
            >
              Manage sources and accounts
            </Button>
          </section>

          <section className="border-t border-outline-variant pt-5">
            <h3 className="text-title-small text-primary">Conversation controls</h3>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={!onUpdateChat || chatPending !== null}
                onClick={() =>
                  void updateChat({ pinned: !flags.pinned }, "pin")
                }
                title={
                  onUpdateChat
                    ? undefined
                    : "This server does not expose conversation settings yet."
                }
              >
                {chatPending === "pin"
                  ? "Saving…"
                  : flags.pinned
                    ? "Unpin"
                    : "Pin"}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={!onUpdateChat || chatPending !== null}
                onClick={() =>
                  void updateChat({ archived: !chat.archived }, "archive")
                }
                title={
                  onUpdateChat
                    ? undefined
                    : "This server does not expose conversation settings yet."
                }
              >
                <ArchiveIcon className="h-3.5 w-3.5" />
                {chatPending === "archive"
                  ? "Saving…"
                  : chat.archived
                    ? "Unarchive"
                    : "Archive"}
              </Button>
              {onSnooze || onUnsnooze ? (
                <div className="relative">
                  {chat.snoozed_until && isSnoozed(chat, Date.now()) ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!onUnsnooze}
                      onClick={() => {
                        if (onUnsnooze) void onUnsnooze(chat);
                      }}
                    >
                      <ClockIcon className="h-3.5 w-3.5" />
                      Unsnooze
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!onSnooze}
                      onClick={() => setSnoozeOpen((value) => !value)}
                      aria-expanded={snoozeOpen}
                      aria-haspopup="dialog"
                    >
                      <ClockIcon className="h-3.5 w-3.5" />
                      Snooze
                    </Button>
                  )}
                  {onSnooze ? (
                    <ScheduleMenu
                      open={snoozeOpen}
                      onClose={() => setSnoozeOpen(false)}
                      label="Snooze conversation"
                      align="left"
                      onPick={(at) => onSnooze(chat, at)}
                    />
                  ) : null}
                </div>
              ) : null}
              {onExport ? (
                <Button variant="quiet" size="sm" onClick={onExport}>
                  <DownloadIcon className="h-3.5 w-3.5" />
                  Export loaded chat
                </Button>
              ) : null}
            </div>
            <div className="mt-4 border-t border-outline-variant pt-3">
              <h4 className="text-title-small text-primary">
                {t("notifications.title")}
              </h4>
              <NotificationLevelPicker
                chat={chat}
                busy={notifBusy}
                disabled={!onSetNotificationLevel}
                onSelect={(level) => void chooseNotificationLevel(level)}
              />
              {notifError ? (
                <p role="alert" className="mt-1 text-label-small text-error">
                  {notifError}
                </p>
              ) : null}
              <p className="mt-1 text-label-small text-on-surface-variant">
                {t("notifications.levelMentionsHint")}.
              </p>
            </div>
            <p className="mt-2 text-label-small text-on-surface-variant">
              Pin, notifications, and archive are stored by the server when it
              exposes conversation settings. Export includes the messages
              currently loaded in this tab.
            </p>
            {chatError ? (
              <p role="alert" className="mt-1 text-label-small text-error">
                {chatError}
              </p>
            ) : null}
          </section>

          <section className="border-t border-outline-variant pt-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-title-small text-primary">Reminders</h3>
              {reminders.length > 0 ? (
                <span className="text-label-small text-on-surface-variant">
                  {reminders.filter((item) => !item.done_at).length} open
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-label-small text-on-surface-variant">
              Reminders are local to your server and only fire an in-app notice.
              Add one from any message menu.
            </p>
            {remindersLoading ? (
              <p className="mt-2 text-label-small text-on-surface-variant" aria-live="polite">
                Loading reminders…
              </p>
            ) : reminders.length === 0 ? (
              <p className="mt-2 text-label-small text-on-surface-variant">No reminders in this chat.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {reminders.map((reminder) => (
                  <li
                    key={reminder.id}
                    className="flex items-start justify-between gap-2 border-b border-outline-variant pb-2 last:border-b-0 last:pb-0"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-body-small text-on-surface">
                        {reminder.note ?? "Message reminder"}
                      </span>
                      <span className="block text-label-small text-on-surface-variant">
                        {reminder.done_at
                          ? `Done ${formatDueTime(reminder.done_at)}`
                          : formatDueTime(reminder.due_at)}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="quiet"
                        size="sm"
                        disabled={reminderBusy !== null}
                        onClick={() =>
                          void updateReminder(reminder, {
                            done: !reminder.done_at,
                          })
                        }
                      >
                        {reminder.done_at ? "Reopen" : "Done"}
                      </Button>
                      <Button
                        variant="quiet"
                        size="sm"
                        disabled={reminderBusy !== null}
                        onClick={() => void deleteReminder(reminder)}
                      >
                        Delete
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {remindersError ? (
              <p role="alert" className="mt-1 text-label-small text-error">
                {remindersError}
              </p>
            ) : null}
          </section>

          <section className="border-t border-outline-variant pt-5">
            <h3 className="text-title-small text-primary">What this source supports</h3>
            <p className="mt-1 text-label-small text-on-surface-variant">
              {available.map((key) => CAPABILITY_LABELS[key]).join(", ")}
            </p>
            {limitations.length > 0 ? (
              <p className="mt-1.5 text-label-small text-on-surface-variant">
                <span className="font-medium text-on-surface">Unavailable: </span>
                {limitations.join(", ")}.
              </p>
            ) : null}
            {source === "whatsapp" ? (
              <p className="mt-2 text-label-small text-on-surface-variant">
                Status updates and call audio are not exposed by the beta bridge.
                A call appears only as a log entry when WhatsApp reports one.
                Disappearing-message timers are shown when the bridge sends them.
              </p>
            ) : null}
          </section>

          <section className="border-t border-outline-variant pt-5">
            <h3 className="text-title-small text-primary">Vault</h3>
            <p className="mt-1 flex items-center gap-2 text-body-medium text-on-surface">
              {locked ? (
                <LockIcon className="h-4 w-4" />
              ) : (
                <UnlockIcon className="h-4 w-4" />
              )}
              {storageMode === "plain"
                ? "Plain storage"
                : locked
                  ? "Encrypted · locked"
                  : "Encrypted · unlocked"}
            </p>
            <p className="mt-1 text-label-small text-on-surface-variant">
              {storageMode === "plain"
                ? "Messages are stored without encryption. Anyone with access to the server files can read them."
                : locked
                  ? "Content is unreadable until you unlock. The server holds no key while locked."
                  : "The server holds the key in memory while unlocked so it can sync messages. It drops the key after the idle timeout or when you lock."}
            </p>
            {!locked && storageMode === "encrypted" ? (
              <Button
                variant="secondary"
                size="sm"
                className="mt-3 w-full"
                onClick={() => void onLock()}
              >
                <LockIcon className="h-4 w-4" />
                Lock now
              </Button>
            ) : null}
          </section>

          <section className="border-t border-outline-variant pt-5">
            <h3 className="text-title-small text-primary">Applies to this conversation</h3>
            <ul className="mt-2 space-y-1.5 text-label-small text-on-surface-variant">
              <li>Deleting a message keeps an archived copy on your server.</li>
              <li>View-once media is best effort; screenshots cannot be prevented.</li>
              <li>
                Messages sent through {chatSource(chat)} are still visible to that
                network.
              </li>
              <li>System notices from the bridge are shown inline.</li>
            </ul>
            <p className="mt-2 flex items-center gap-1.5 text-label-small text-on-surface-variant">
              <BellOffIcon className="h-3.5 w-3.5" />
              In-app notifications follow the conversation&apos;s notification
              level and snooze.
            </p>
          </section>

          <section className="border-t border-outline-variant pt-5">
            <h3 className="text-title-small text-error">Danger zone</h3>
            <p className="mt-1 text-label-small text-on-surface-variant">
              Logging out revokes this session and locks the vault. It does not
              delete messages. Account deletion is not available in this build.
            </p>
            <Button
              variant="danger"
              size="sm"
              className="mt-3 w-full"
              onClick={() => setLogoutOpen(true)}
            >
              Log out
            </Button>
            <Link
              href="/app/sources"
              onClick={onClose}
              className="m3-state mt-2 inline-flex min-h-8 items-center rounded-full px-2 text-label-large text-primary underline underline-offset-4"
            >
              Manage connected sources
            </Link>
          </section>
        </div>
      </aside>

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
        <p className="text-body-medium text-on-surface-variant">
          Messages stay on the server. The vault locks when the session ends. To
          return, sign in as {user?.username ?? "this account"}, then unlock.
        </p>
      </ConfirmDialog>
    </>
  );
}
