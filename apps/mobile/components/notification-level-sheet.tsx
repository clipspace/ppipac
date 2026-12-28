/**
 * Shared three-choice notification picker for one chat.
 *
 * Applies the choice optimistically to the cached chat, PATCHes the server,
 * reverts on failure, and keeps the sheet open with an honest hint when the
 * source bridge could not apply the same level (WhatsApp has no mentions-only
 * mute, Instagram only mute/unmute, etc.). Local-only changes stay quiet.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import type { Contact, NotificationLevel } from "@ppipac/contracts";

import { api, describeError } from "@/lib/api";
import { normalizeChat } from "@/lib/beta";
import {
  buildContactDirectory,
  resolveChatTitle,
} from "@/lib/contact-names";
import { useI18n } from "@/lib/i18n";
import {
  chatNotificationPatch,
  effectiveNotificationLevel,
  NOTIFICATION_LEVELS,
  notificationLevelHintKey,
  notificationLevelLabelKey,
  planMuteResultNotice,
  type MuteResultNotice,
} from "@/lib/notification-level";
import {
  MuteRequestCoordinator,
  rollbackNotificationLevel,
} from "@/lib/notification-level-request";
import { isOfflineNotice, offlineCopy } from "@/lib/offline";
import { dismissChatNotification } from "@/lib/push";
import { queryClient, queryKeys, useCachedData } from "@/lib/query";
import { updateChat as updateChatCache } from "@/lib/sync";
import { colors, fonts, radius } from "@/lib/theme";
import { useOffline } from "@/lib/use-offline";
import type { BetaChat, ChatRow } from "@/lib/types";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Icon, type IconName } from "./ui/icons";
import { Notice } from "./ui/notice";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

function levelIcon(level: NotificationLevel): IconName {
  if (level === "none") return "bellOff";
  if (level === "mentions") return "chat";
  return "bell";
}

function readCachedChat(id: string): BetaChat | null {
  const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
  const row = rows.find((item) => item.chat.id === id)?.chat;
  if (row) return row;
  return queryClient.getQueryData<BetaChat>(queryKeys.chat(id)) ?? null;
}

export function NotificationLevelSheet({
  visible,
  chat,
  onClose,
}: {
  visible: boolean;
  chat: BetaChat | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { offline } = useOffline();
  const contacts = useCachedData<Contact[]>(queryKeys.contacts) ?? [];
  const contactDirectory = useMemo(
    () => buildContactDirectory(contacts),
    [contacts],
  );
  const chatTitle = chat
    ? (resolveChatTitle(chat, contactDirectory) ??
      t("chat.conversationFallback"))
    : null;
  const [level, setLevel] = useState<NotificationLevel>("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<MuteResultNotice | null>(null);

  const coordinatorRef = useRef<MuteRequestCoordinator | null>(null);
  if (!coordinatorRef.current) {
    coordinatorRef.current = new MuteRequestCoordinator();
  }
  const coordinator = coordinatorRef.current;
  const activeChatIdRef = useRef<string | null>(null);
  activeChatIdRef.current = visible && chat ? chat.id : null;

  useEffect(() => {
    // Closing, reopening or switching chats invalidates any in-flight PATCH so
    // its response cannot touch this sheet or hack the cache later.
    coordinator.reset();
    if (!visible || !chat) {
      setBusy(false);
      setError(null);
      setHint(null);
      return;
    }
    setLevel(effectiveNotificationLevel(chat));
    setBusy(false);
    setError(null);
    setHint(null);
    // Only re-seed when the sheet opens for a chat; level changes inside this
    // sheet are owned by the optimistic/PATCH flow below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, chat?.id]);

  const currentChat = chat;
  const selected = level;

  function closeSheet() {
    coordinator.reset();
    setBusy(false);
    onClose();
  }

  async function choose(next: NotificationLevel) {
    if (!currentChat || busy) return;
    if (next === selected) {
      closeSheet();
      return;
    }
    if (offline) {
      setError(offlineCopy("mute"));
      setHint(null);
      return;
    }

    const original = currentChat;
    const request = coordinator.start(original, next);
    const optimistic = request.optimistic;
    updateChatCache(optimistic);
    setLevel(next);
    setError(null);
    setHint(null);
    setBusy(true);

    try {
      const raw = await api.updateChat(original.id, chatNotificationPatch(next));
      if (!coordinator.finish(request, activeChatIdRef.current)) return;
      const updated = normalizeChat(raw) ?? optimistic;
      updateChatCache(updated);
      if (next === "none") {
        void dismissChatNotification(original.id);
      }
      const notice = planMuteResultNotice(next, raw.mute_result ?? null);
      setBusy(false);
      if (notice) {
        setHint(notice);
      } else {
        closeSheet();
      }
    } catch (cause) {
      if (!coordinator.finish(request, activeChatIdRef.current)) return;
      const current = readCachedChat(original.id);
      const restored = rollbackNotificationLevel(current, optimistic, original);
      if (restored) updateChatCache(restored);
      setLevel(effectiveNotificationLevel(restored ?? current ?? original));
      setBusy(false);
      setError(describeError(cause));
    }
  }

  const hintText = hint
    ? t(
        hint.key,
        hint.mode
          ? { mode: t(notificationLevelLabelKey(hint.mode)) }
          : undefined,
      )
    : null;
  const errorOffline = error ? isOfflineNotice(error) : false;

  return (
    <Sheet visible={visible && Boolean(chat)} onClose={closeSheet}>
      <View style={styles.header}>
        <AppText variant="section" numberOfLines={1}>
          {t("notifications.title")}
        </AppText>
        {chat ? (
          <AppText variant="meta" numberOfLines={1}>
            {chatTitle}
          </AppText>
        ) : null}
      </View>
      <Rule />
      {NOTIFICATION_LEVELS.map((option) => {
        const active = option === selected;
        return (
          <View key={option}>
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked: active, disabled: busy }}
              accessibilityLabel={`${t(notificationLevelLabelKey(option))}. ${t(
                notificationLevelHintKey(option),
              )}`}
              disabled={busy}
              onPress={() => void choose(option)}
              style={({ pressed }) => [
                styles.option,
                pressed ? { opacity: 0.72 } : null,
                busy ? { opacity: 0.55 } : null,
              ]}
            >
              <View
                style={[
                  styles.optionIcon,
                  active ? styles.optionIconActive : null,
                ]}
              >
                <Icon
                  name={levelIcon(option)}
                  size={19}
                  color={active ? colors.accent : colors.moss}
                />
              </View>
              <View style={styles.optionCopy}>
                <AppText
                  variant="body"
                  style={active ? { fontFamily: fonts.uiMedium } : undefined}
                >
                  {t(notificationLevelLabelKey(option))}
                </AppText>
                <AppText variant="micro">
                  {t(notificationLevelHintKey(option))}
                </AppText>
              </View>
              {active ? (
                <Icon name="check" size={18} color={colors.accent} />
              ) : null}
            </Pressable>
            <Rule color={colors.rule} />
          </View>
        );
      })}
      {busy ? (
        <View style={styles.busyRow}>
          <ActivityIndicator size="small" color={colors.moss} />
        </View>
      ) : null}
      {error ? (
        <Notice tone={errorOffline ? "offline" : "danger"}>
          {error}
        </Notice>
      ) : null}
      {hintText ? (
        <Notice
          tone="warn"
          action={
            <TextButton onPress={closeSheet}>{t("common.done")}</TextButton>
          }
        >
          {hintText}
        </Notice>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  header: { gap: 2, paddingBottom: 4 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 64,
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  optionIcon: {
    width: 38,
    height: 38,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
  },
  optionIconActive: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.accent,
  },
  optionCopy: { flex: 1, minWidth: 0, gap: 1 },
  busyRow: { alignItems: "center", paddingVertical: 8 },
});
