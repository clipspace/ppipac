"use client";

import { useMemo } from "react";
import type { Message } from "@ppipac/contracts";

import { Avatar } from "@/components/avatar";
import type { PollNameLookup } from "@/components/poll-voters";
import { Modal } from "@/components/ui/dialog";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import type { BetaMessage, ChatSource, MessageRead } from "@/lib/beta";
import { formatFullTimestamp, formatPhone } from "@/lib/format";
import { useI18n, type I18nValue } from "@/lib/i18n";

function identityDigits(value: string): string {
  const user = value.split("@")[0]?.split(":")[0] ?? value;
  return user.replace(/\D/g, "");
}

function readTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

function isSelfReader(reader: MessageRead, selfIds: readonly string[]): boolean {
  const remoteId = reader.remote_id.trim();
  if (!remoteId) return true;
  const remoteLower = remoteId.toLowerCase();
  const remoteDigits = identityDigits(remoteId);
  return selfIds.some((selfId) => {
    const candidate = selfId.trim();
    if (!candidate) return false;
    if (candidate.toLowerCase() === remoteLower) return true;
    const candidateDigits = identityDigits(candidate);
    return candidateDigits !== "" && candidateDigits === remoteDigits;
  });
}

/**
 * Honest, display-ready reader rows: drop malformed/self rows, collapse
 * duplicates (newest read time wins, missing name filled in) and keep a stable
 * order. Mirrors mobile `lib/seen-by.ts`.
 */
export function normalizeMessageReaders(
  readers: readonly MessageRead[] | null | undefined,
  selfIds: readonly string[] = [],
): MessageRead[] {
  if (!readers || readers.length === 0) return [];
  const byId = new Map<string, { reader: MessageRead; index: number }>();
  readers.forEach((reader, index) => {
    const remoteId = reader.remote_id?.trim() ?? "";
    if (!remoteId) return;
    const trimmed =
      remoteId === reader.remote_id
        ? reader
        : ({ ...reader, remote_id: remoteId } as MessageRead);
    if (isSelfReader(trimmed, selfIds)) return;
    const existing = byId.get(remoteId);
    if (!existing) {
      byId.set(remoteId, { reader: trimmed, index });
      return;
    }
    const existingAt = readTime(existing.reader.read_at);
    const nextAt = readTime(trimmed.read_at);
    if (nextAt !== null && (existingAt === null || nextAt > existingAt)) {
      byId.set(remoteId, {
        reader: {
          ...trimmed,
          name: trimmed.name ?? existing.reader.name ?? null,
        },
        index: existing.index,
      });
    } else if (!existing.reader.name && trimmed.name) {
      byId.set(remoteId, {
        reader: { ...existing.reader, name: trimmed.name },
        index: existing.index,
      });
    }
  });
  return [...byId.values()]
    .sort((left, right) => {
      const leftAt = readTime(left.reader.read_at);
      const rightAt = readTime(right.reader.read_at);
      if (leftAt !== null && rightAt !== null && leftAt !== rightAt) {
        return leftAt - rightAt;
      }
      if (leftAt !== null && rightAt === null) return -1;
      if (leftAt === null && rightAt !== null) return 1;
      return left.index - right.index;
    })
    .map(({ reader }) => reader);
}

function readerLabel(
  reader: MessageRead,
  directory: PollNameLookup | null | undefined,
  t: I18nValue["t"],
): string {
  const reported = reader.name?.trim() ?? "";
  if (reported) return reported;
  const directoryName = directory?.nameFor(reader.remote_id)?.trim() ?? "";
  if (directoryName) return directoryName;
  const token = reader.remote_id.split(/[@:]/)[0] ?? "";
  if (reader.remote_id.endsWith("@s.whatsapp.net") && /^\d+$/.test(token)) {
    return formatPhone(`+${token}`);
  }
  return t("seen.someone");
}

/** `Seen by Ina, Adam and 2 others`, or null when there are no readers. */
export function seenBySummary(
  readers: readonly MessageRead[] | null | undefined,
  options: {
    directory?: PollNameLookup | null;
    selfIds?: readonly string[];
    t: I18nValue["t"];
    maxNames?: number;
  },
): string | null {
  const visible = normalizeMessageReaders(readers, options.selfIds);
  if (visible.length === 0) return null;
  const labels = visible.map((reader) =>
    readerLabel(reader, options.directory, options.t),
  );
  const maxNames = Math.max(1, options.maxNames ?? 3);
  const shown = labels.slice(0, maxNames);
  const others = labels.length - shown.length;
  const { t } = options;
  if (others > 0) {
    return t(others === 1 ? "seen.andOther" : "seen.andOthers", {
      names: shown.join(", "),
      count: others,
    });
  }
  const joined =
    shown.length === 1
      ? (shown[0] ?? "")
      : t("seen.joinAnd", {
          names: shown.slice(0, -1).join(", "),
          last: shown[shown.length - 1] ?? "",
        });
  return t("seen.by", { names: joined });
}

export function canShowSeenBy(status: Message["status"]): boolean {
  return status === "read" || status === "delivered" || status === "sent";
}

/** Newest outgoing message with visible readers, for the single footer line. */
export function latestSeenByMessageId(
  messages: readonly Message[],
  options: {
    direct?: boolean;
    leaveIds?: readonly string[];
  } = {},
): string | null {
  if (options.direct) return null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    if (message.direction !== "outgoing") continue;
    if (!canShowSeenBy(message.status)) continue;
    const beta = message as BetaMessage;
    const selfIds = [
      ...(options.leaveIds ?? []),
      ...(message.sender_id ? [message.sender_id] : []),
    ];
    if (normalizeMessageReaders(beta.reads, selfIds).length === 0) continue;
    return message.id;
  }
  return null;
}

export function MessageReadersSheet({
  open,
  onClose,
  message,
  chatId,
  source,
  directory,
  selfIds,
}: {
  open: boolean;
  onClose: () => void;
  message: Message;
  chatId: string;
  source: ChatSource;
  directory?: PollNameLookup | null;
  selfIds?: readonly string[];
}) {
  const { t, locale } = useI18n();
  const beta = message as BetaMessage;
  const readers = useMemo(() => {
    const ids = [
      ...(selfIds ?? []),
      ...(message.sender_id ? [message.sender_id] : []),
    ];
    return normalizeMessageReaders(beta.reads, ids);
  }, [beta.reads, message.sender_id, selfIds]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("seen.title")}
      description={
        readers.length === 1
          ? t("seen.countOne")
          : t("seen.countOther", { count: readers.length })
      }
    >
      {readers.length === 0 ? (
        <p className="text-meta leading-[18px] text-moss">{t("seen.empty")}</p>
      ) : (
        <ul className="yord-row-list -mx-1">
          {readers.map((reader) => {
            const label = readerLabel(reader, directory, t);
            return (
              <li
                key={reader.remote_id}
                className="flex min-h-[52px] items-center gap-3 px-1 py-2"
              >
                <Avatar
                  name={label}
                  size={38}
                  chatId={chatId}
                  senderId={reader.remote_id}
                  enabled={sourceHasProfilePhotos(source)}
                  label={label}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-message leading-[21px] text-ink">
                    {label}
                  </p>
                  <p className="truncate text-micro leading-[15.4px] tabular-nums text-moss">
                    {formatFullTimestamp(reader.read_at, locale)}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
