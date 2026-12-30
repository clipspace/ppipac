import { useCallback, useEffect, useState } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

import { offlineBanner } from "@/lib/offline";
import { useI18n } from "@/lib/i18n";
import {
  outboxAttention,
  outboxNextAttentionAt,
  type OutboxEntry,
} from "@/lib/outbox";
import { retryOutboxNow } from "@/lib/outbox-runtime";
import { queryClient, queryKeys } from "@/lib/query";
import { outboxWaitReason } from "@/lib/send-error";
import { colors } from "@/lib/theme";
import type { ChatRow } from "@/lib/types";
import { useOffline } from "@/lib/use-offline";
import { useOutbox } from "@/lib/use-outbox";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Notice } from "./ui/notice";

/**
 * One calm line while the server cannot be reached, plus the outbox queue
 * count: pending messages are delivered automatically when the connection is
 * back, and the action flushes them (or checks the server) right away.
 */
export function OfflineBanner({ style }: { style?: StyleProp<ViewStyle> }) {
  const { t } = useI18n();
  const { offline, lastContactAt, retry } = useOffline();
  const { counts, entries } = useOutbox();
  const [checking, setChecking] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // A normal online send is quiet. Once an entry has been waiting past the
  // stall threshold, re-render once so the banner can appear without polling.
  useEffect(() => {
    if (offline) return;
    const nowMs = Date.now();
    // Only a queued entry can turn into a stall later; an in-flight upload or
    // send is progress and stays quiet.
    const hasActive = entries.some(
      (entry: OutboxEntry) =>
        entry.status === "queued" ||
        entry.status === "uploading" ||
        entry.status === "sending",
    );
    if (!hasActive) return;
    const next = outboxNextAttentionAt(entries, nowMs);
    if (next === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, next - nowMs) + 25);
    return () => clearTimeout(timer);
  }, [offline, entries]);

  const attention = outboxAttention(entries, now);
  const queued = offline ? counts.pending : attention.stalled;
  const failed = offline ? 0 : attention.failed;
  const locked = counts.paused;
  const waiting = queued + locked + failed;
  const attentionCount = offline ? queued : attention.total;

  const check = useCallback(() => {
    setChecking(true);
    const task = waiting > 0 ? retryOutboxNow() : retry();
    void task.finally(() => setChecking(false));
  }, [retry, waiting]);

  if (!offline && waiting === 0) return null;

  const queueLabel =
    attentionCount > 0
      ? t(
          offline
            ? attentionCount === 1
              ? "offline.outboxQueuedOne"
              : "offline.outboxQueuedOther"
            : attentionCount === 1
              ? "offline.outboxRetryingOne"
              : "offline.outboxRetryingOther",
          { count: attentionCount },
        )
      : locked > 0
        ? t(locked === 1 ? "offline.outboxLockedOne" : "offline.outboxLockedOther", {
            count: locked,
          })
        : null;

  // Online, only a stalled queue names the reason; pending/acceptance chatter
  // stays out of the banner so a normal send never reads as a problem.
  const reason = !offline && queued > 0 ? outboxWaitReason(entries) : null;
  const reasonChat = reason
    ? queryClient
        .getQueryData<ChatRow[]>(queryKeys.chats)
        ?.find((row) => row.chat.id === reason.chatId)?.chat.title
    : null;

  return (
    <View style={style}>
      <Notice
        tone="offline"
        action={
          <TextButton
            onPress={check}
            disabled={checking}
            color={colors.ink}
            accessibilityLabel={
              waiting > 0
                ? t("offline.outboxSendNow")
                : t("offline.tryAgainA11y")
            }
          >
            {checking
              ? t("offline.checking")
              : waiting > 0
                ? t("offline.outboxSendNow")
                : t("common.retry")}
          </TextButton>
        }
      >
        {offline && queueLabel ? (
          <View style={{ gap: 2 }}>
            <AppText variant="meta" color={colors.moss}>
              {offlineBanner(lastContactAt)}
            </AppText>
            <AppText variant="meta" color={colors.ink}>
              {queueLabel}
            </AppText>
          </View>
        ) : offline ? (
          offlineBanner(lastContactAt)
        ) : reason ? (
          <View style={{ gap: 2 }}>
            <AppText variant="meta" color={colors.ink}>
              {queueLabel}
            </AppText>
            <AppText variant="meta" color={colors.moss}>
              {reasonChat
                ? `${reasonChat}: ${t(reason.detailKey)}`
                : t(reason.detailKey)}
            </AppText>
          </View>
        ) : (
          queueLabel ?? ""
        )}
      </Notice>
    </View>
  );
}
