import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { AppText } from "@/components/ui/app-text";
import { IconButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { api, describeError } from "@/lib/api";
import { openChat } from "@/lib/chat-nav";
import {
  buildContactDirectory,
  resolveChatTitle,
} from "@/lib/contact-names";
import { cachedDeviceContacts } from "@/lib/device-contacts";
import { messageSnippet } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { queryKeys, useCachedData } from "@/lib/query";
import { colors, radius } from "@/lib/theme";
import type { Contact } from "@ppipac/contracts";
import type { BetaMessage, ChatRow } from "@/lib/types";

function formatSavedAt(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return date.toLocaleString();
}

export default function SavedScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const contacts = useCachedData<Contact[]>(queryKeys.contacts) ?? [];
  const contactDirectory = useMemo(
    () => buildContactDirectory(contacts),
    [contacts],
  );
  const [messages, setMessages] = useState<BetaMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const saved = await api.savedMessages(SAVED_PAGE_SIZE, 0);
      setMessages(saved.messages);
      setNextOffset(saved.has_more ? saved.next_offset : null);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMore = useCallback(async () => {
    if (nextOffset === null || loadingMore) return;
    setLoadingMore(true);
    try {
      const saved = await api.savedMessages(SAVED_PAGE_SIZE, nextOffset);
      setMessages((current) => {
        const seen = new Set(current.map((message) => message.id));
        return [...current, ...saved.messages.filter((message) => !seen.has(message.id))];
      });
      setNextOffset(saved.has_more ? saved.next_offset : null);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, nextOffset]);

  useEffect(() => {
    void load();
  }, [load]);

  const chatById = useMemo(() => {
    const map = new Map<string, ChatRow>();
    for (const row of rows ?? []) map.set(row.chat.id, row);
    return map;
  }, [rows]);

  const remove = useCallback(async (message: BetaMessage) => {
    setBusyId(message.id);
    try {
      await api.setStarred(message.id, false);
      setMessages((current) => current.filter((item) => item.id !== message.id));
      setNextOffset((current) =>
        current === null ? null : Math.max(0, current - 1),
      );
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusyId(null);
    }
  }, []);

  return (
    <Screen>
      <View style={styles.header}>
        <IconButton icon="back" label={t("common.back")} onPress={() => router.back()} />
        <View style={styles.headerBody}>
          <AppText variant="title">{t("saved.title")}</AppText>
          <AppText variant="micro">
            {loading
              ? t("saved.reading")
              : t(
                  messages.length === 1 ? "saved.countOne" : "saved.countOther",
                  { count: messages.length },
                )}
          </AppText>
        </View>
        <IconButton
          icon="retry"
          label={t("saved.refreshA11y")}
          onPress={() => void load()}
        />
      </View>
      <Rule />
      <ScrollView contentContainerStyle={styles.list}>
        {error ? (
          <View style={styles.notice}>
            <Notice tone="danger">{error}</Notice>
          </View>
        ) : null}
        {!loading && messages.length === 0 ? (
          <EmptyState
            title={t("saved.emptyTitle")}
            body={t("saved.emptyBody")}
            action={
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push("/(app)")}
                style={({ pressed }) => [
                  styles.primary,
                  pressed ? { backgroundColor: colors.signal } : null,
                ]}
              >
                <AppText variant="label" color={colors.paper}>
                  {t("saved.backToConversations")}
                </AppText>
              </Pressable>
            }
          />
        ) : null}
        {messages.map((message) => {
          const row = chatById.get(message.chat_id);
          const title = row
            ? (resolveChatTitle(
                row.chat,
                contactDirectory,
                cachedDeviceContacts(),
              ) ?? t("saved.unknownConversation"))
            : t("saved.unknownConversation");
          const source = row?.chat.source ?? message.source ?? "local";
          return (
            <View key={message.id} style={styles.item}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("saved.openA11y", { title })}
                onPress={() => openChat(router, message.chat_id)}
                style={({ pressed }) => [
                  styles.itemBody,
                  pressed ? { backgroundColor: colors.wash } : null,
                ]}
              >
                <View style={styles.itemHeader}>
                  <AppText variant="label" numberOfLines={1} style={styles.itemTitle}>
                    {title}
                  </AppText>
                  <AppText variant="micro">{source}</AppText>
                </View>
                <AppText variant="body" numberOfLines={4} style={styles.snippet}>
                  {message.deleted
                    ? t("saved.deleted")
                    : messageSnippet(message) || t("common.attachment")}
                </AppText>
                <AppText variant="micro">
                  {t("saved.sentAt", { time: formatSavedAt(message.timestamp) })}
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("saved.removeA11y")}
                disabled={busyId === message.id}
                onPress={() => void remove(message)}
                style={({ pressed }) => [
                  styles.remove,
                  pressed ? { backgroundColor: colors.wash } : null,
                ]}
              >
                <Icon name="star" size={16} color={colors.signal} />
              </Pressable>
            </View>
          );
        })}
        {nextOffset !== null ? (
          <Pressable
            accessibilityRole="button"
            disabled={loadingMore}
            onPress={() => void loadMore()}
            style={({ pressed }) => [
              styles.loadMore,
              pressed ? { backgroundColor: colors.wash } : null,
            ]}
          >
            <AppText variant="label">
              {loadingMore ? t("common.loadingMore") : t("saved.loadOlder")}
            </AppText>
          </Pressable>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const SAVED_PAGE_SIZE = 100;

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  headerBody: { flex: 1, gap: 2 },
  list: { paddingHorizontal: 16, paddingBottom: 40 },
  notice: { paddingTop: 12 },
  item: {
    flexDirection: "row",
    alignItems: "flex-start",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.rule,
  },
  itemBody: { flex: 1, paddingVertical: 12, paddingRight: 8, gap: 4 },
  itemHeader: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  itemTitle: { flex: 1 },
  snippet: { lineHeight: 21 },
  remove: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.control,
  },
  loadMore: {
    alignSelf: "center",
    marginTop: 20,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
  },
  primary: {
    alignSelf: "center",
    backgroundColor: colors.ink,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.control,
  },
});
