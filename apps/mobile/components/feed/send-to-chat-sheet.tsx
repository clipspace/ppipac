import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { ChatRowItem } from "@/components/chat-row";
import { AppText } from "@/components/ui/app-text";
import { IconButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { SearchField } from "@/components/ui/search-field";
import { Sheet } from "@/components/ui/sheet";
import { api } from "@/lib/api";
import { appendSentNotificationForMessage } from "@/lib/notification-thread";
import { filterChatRows } from "@/lib/chat-search";
import { cachedDeviceContacts } from "@/lib/device-contacts";
import {
  buildContactDirectory,
  resolveChatTitle,
} from "@/lib/contact-names";
import { useI18n } from "@/lib/i18n";
import { useChatPrefs } from "@/lib/local-prefs";
import {
  invalidateChatMedia,
  queryClient,
  queryKeys,
  useCachedData,
} from "@/lib/query";
import { colors, space } from "@/lib/theme";
import type { ChatRow } from "@/lib/types";
import type { Contact } from "@ppipac/contracts";

const MAX_VISIBLE_ROWS = 80;

/**
 * Reusable "send this text to a chat" sheet. The feed uses it with an
 * Instagram permalink; future sources only need to supply their own text.
 *
 * The sheet lists cached chats (filtered with the same contact search as the
 * share screen), sends `text` with `api.sendMessage`, and reports progress and
 * failures inline. Muted chats are allowed; only sending to the same chat is
 * blocked while a request is in flight.
 */
export function SendToChatSheet({
  visible,
  onClose,
  text,
  onSent,
}: {
  visible: boolean;
  onClose: () => void;
  /** Text sent verbatim as one message; null disables sending. */
  text: string | null;
  /** Called after the message was accepted; receives the chat title if known. */
  onSent?: (title: string | null) => void;
}) {
  const { t } = useI18n();
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const contactsQuery = useCachedData<Contact[]>(queryKeys.contacts);
  const { prefs } = useChatPrefs();
  const [query, setQuery] = useState("");
  const [busyChatId, setBusyChatId] = useState<string | null>(null);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const cleanText = typeof text === "string" ? text.trim() : "";

  useEffect(() => {
    if (!visible) return;
    busyRef.current = false;
    setQuery("");
    setError(null);
    setBusyChatId(null);
  }, [visible, cleanText]);

  const visibleRows = useMemo(
    () =>
      filterChatRows(rows ?? [], query, {
        contacts: contactsQuery ?? [],
        prefs,
        deviceContacts: cachedDeviceContacts(),
      }),
    [contactsQuery, prefs, query, rows],
  );
  const limitedRows = useMemo(
    () => visibleRows.slice(0, MAX_VISIBLE_ROWS),
    [visibleRows],
  );
  const contactDirectory = useMemo(
    () => buildContactDirectory(contactsQuery ?? []),
    [contactsQuery],
  );

  const busyRow = useMemo(
    () => (rows ?? []).find((row) => row.chat.id === busyChatId) ?? null,
    [busyChatId, rows],
  );
  const busyTitle = busyRow
    ? (resolveChatTitle(busyRow.chat, contactDirectory) ??
      t("chat.conversationFallback"))
    : t("experimental.actions.sendTitle");

  const handleClose = useCallback(() => {
    if (busyRef.current || busyChatId) return;
    setQuery("");
    setError(null);
    onClose();
  }, [busyChatId, onClose]);

  const pick = useCallback(
    async (chatId: string) => {
      if (busyRef.current || busyChatId || !cleanText) return;
      busyRef.current = true;
      setBusyChatId(chatId);
      setError(null);
      try {
        const saved = await api.sendMessage(chatId, { text: cleanText });
        appendSentNotificationForMessage(saved, { chatId });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.messages(chatId),
        });
        void queryClient.invalidateQueries({ queryKey: queryKeys.chats });
        invalidateChatMedia(chatId);
        const row = (rows ?? []).find((entry) => entry.chat.id === chatId);
        const title = row
          ? (resolveChatTitle(row.chat, contactDirectory) ?? null)
          : null;
        busyRef.current = false;
        setBusyChatId(null);
        onSent?.(title);
        onClose();
      } catch (cause) {
        busyRef.current = false;
        setError(
          cause instanceof Error && cause.message.trim()
            ? cause.message
            : t("experimental.actions.sendFailed"),
        );
        setBusyChatId(null);
      }
    },
    [busyChatId, cleanText, contactDirectory, onClose, onSent, rows, t],
  );

  const openChat = useCallback(
    (id: string) => {
      void pick(id);
    },
    [pick],
  );

  const needle = query.trim();
  const header = (
    <View style={styles.header}>
      <View style={styles.headerTop}>
        <View style={styles.headerCopy}>
          <AppText variant="section" numberOfLines={1}>
            {t("experimental.actions.sendTitle")}
          </AppText>
          <AppText variant="micro" color={colors.muted} numberOfLines={1}>
            {cleanText
              ? t("experimental.actions.sendHint")
              : t("experimental.actions.sendNoLink")}
          </AppText>
        </View>
        <IconButton
          icon="close"
          label={t("common.close")}
          color={colors.mutedStrong}
          onPress={handleClose}
        />
      </View>
      <SearchField
        value={query}
        onChangeText={setQuery}
        placeholder={t("chat.searchPlaceholder")}
        accessibilityLabel={t("chat.searchPlaceholder")}
        clearLabel={t("chat.clearSearch")}
      />
      {busyChatId ? (
        <View style={styles.busyRow}>
          <ActivityIndicator size="small" color={colors.muted} />
          <AppText variant="micro" color={colors.muted} numberOfLines={1}>
            {busyRow
              ? t("share.sendingTo", { title: busyTitle })
              : t("share.sending")}
          </AppText>
        </View>
      ) : null}
    </View>
  );

  return (
    <Sheet
      visible={visible}
      onClose={handleClose}
      closeInPlace={busyChatId !== null}
      header={header}
      maxHeightRatio={0.84}
    >
      <View style={styles.body}>
        {error ? (
          <View style={styles.notice}>
            <Notice tone="danger">{error}</Notice>
          </View>
        ) : null}
        {!cleanText ? (
          <AppText variant="meta" color={colors.muted} style={styles.emptyText}>
            {t("experimental.actions.sendNoLink")}
          </AppText>
        ) : rows === undefined ? (
          <View style={styles.loading}>
            <ActivityIndicator size="small" color={colors.muted} />
            <AppText variant="micro" color={colors.muted}>
              {t("share.loadingChats")}
            </AppText>
          </View>
        ) : limitedRows.length === 0 ? (
          <EmptyState
            title={
              needle
                ? t("share.noMatchTitle", { query: needle })
                : t("share.noChatsTitle")
            }
            body={
              needle ? t("share.noMatchBody") : t("share.noChatsBody")
            }
          />
        ) : (
          <View>
            {limitedRows.map((row) => {
              const busy = busyChatId === row.chat.id;
              return (
                <View
                  key={row.chat.id}
                  style={[styles.rowWrap, busy ? styles.rowBusy : null]}
                >
                  <ChatRowItem
                    row={row}
                    onOpen={openChat}
                    contactDirectory={contactDirectory}
                  />
                  {busy ? (
                    <View style={styles.rowSpinner} pointerEvents="none">
                      <ActivityIndicator size="small" color={colors.muted} />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  header: { gap: space.sm, paddingHorizontal: space.xs },
  headerTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  headerCopy: { flex: 1, gap: 2, minWidth: 0 },
  busyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  body: { paddingHorizontal: space.xs },
  notice: { paddingVertical: space.sm },
  emptyText: { paddingVertical: space.md },
  loading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    paddingVertical: space.xl,
  },
  rowWrap: { position: "relative" },
  rowBusy: { opacity: 0.55 },
  rowSpinner: {
    position: "absolute",
    right: space.lg,
    top: 0,
    bottom: 0,
    justifyContent: "center",
  },
});
