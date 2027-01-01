"use client";

import type { Chat, NotificationLevel } from "@ppipac/contracts";

import { NotificationLevelPicker } from "@/components/notification-level-picker";
import { Modal } from "@/components/ui/dialog";
import {
  BridgeIcon,
  ClockIcon,
  PinIcon,
  ShareIcon,
  StarIcon,
} from "@/components/ui/icons";
import { chatFlags, type ChatActionPatch } from "@/lib/beta";
import { useI18n } from "@/lib/i18n";

export interface MobileChatActionsProps {
  chat: Chat | null;
  title: string;
  snoozed: boolean;
  onClose: () => void;
  onOpen: (chat: Chat) => void;
  onShare: (chat: Chat, title: string) => void;
  onPatch: (chat: Chat, patch: ChatActionPatch) => void;
  onSetNotificationLevel?: (
    chat: Chat,
    level: NotificationLevel,
  ) => void;
  onUnsnooze?: (chat: Chat) => void;
  onOpenScheduled?: () => void;
}

function ActionRow({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex min-h-12 w-full items-center gap-3 border-b border-rule px-1 py-2 text-left text-ui text-ink transition-colors last:border-b-0 hover:bg-paper-sunk focus-visible:bg-paper-sunk focus-visible:outline-none"
    >
      <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center text-moss">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

/**
 * Long-press menu for a mobile inbox row, mirroring native's action sheet
 * (open, pin, notifications, share, scheduled, unsnooze) plus a star toggle so
 * the Starred inbox chip is usable on web too.
 */
export function MobileChatActions({
  chat,
  title,
  snoozed,
  onClose,
  onOpen,
  onShare,
  onPatch,
  onSetNotificationLevel,
  onUnsnooze,
  onOpenScheduled,
}: MobileChatActionsProps) {
  const { t } = useI18n();
  const flags = chat ? chatFlags(chat) : { pinned: false, starred: false, labels: [] };

  return (
    <Modal
      open={Boolean(chat)}
      onClose={onClose}
      title={title || t("nav.conversations")}
      width="sm"
    >
      {chat ? (
        <div className="flex flex-col" role="menu" aria-label={title}>
          <ActionRow
            icon={<BridgeIcon className="h-[18px] w-[18px]" />}
            label={t("chat.openConversation")}
            onClick={() => onOpen(chat)}
          />
          <ActionRow
            icon={
              <StarIcon
                className="h-[18px] w-[18px]"
                fill={flags.starred ? "currentColor" : "none"}
              />
            }
            label={flags.starred ? t("details.unstar") : t("details.star")}
            onClick={() => onPatch(chat, { starred: !flags.starred })}
          />
          <ActionRow
            icon={<PinIcon className="h-[18px] w-[18px]" />}
            label={flags.pinned ? t("chat.unpin") : t("chat.pinToTop")}
            onClick={() => onPatch(chat, { pinned: !flags.pinned })}
          />
          <ActionRow
            icon={<ShareIcon className="h-[18px] w-[18px]" />}
            label={t("share.chat")}
            onClick={() => onShare(chat, title)}
          />
          {onOpenScheduled ? (
            <ActionRow
              icon={<ClockIcon className="h-[18px] w-[18px]" />}
              label={t("chat.scheduledMessages")}
              onClick={onOpenScheduled}
            />
          ) : null}
          {snoozed && onUnsnooze ? (
            <ActionRow
              icon={<ClockIcon className="h-[18px] w-[18px]" />}
              label={t("chat.unsnooze")}
              onClick={() => onUnsnooze(chat)}
            />
          ) : null}

          {onSetNotificationLevel ? (
            <div className="mt-3 border-t border-rule pt-3">
              <p className="mb-1 px-1 text-[11px] leading-[15.4px] font-semibold text-moss">
                {t("notifications.title")}
              </p>
              <NotificationLevelPicker
                compact
                chat={chat}
                onSelect={(next) => onSetNotificationLevel(chat, next)}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}
