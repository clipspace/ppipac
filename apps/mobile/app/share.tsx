/**
 * Where text or files shared from another app land: the shared text and the
 * file (or files) on top, the chat they should go to below. Picking a chat
 * sends shared text as a normal message, parks any prepared assets for that
 * chat's composer, and opens the conversation; cancelling drops everything.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { BackHandler, ScrollView, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { FlashList } from "@shopify/flash-list";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ChatRowItem } from "@/components/chat-row";
import { BootScreen } from "@/components/boot-screen";
import { AuthRedirect } from "@/components/error-boundary";
import { AppText } from "@/components/ui/app-text";
import { IconButton, TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon, type IconName } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Screen } from "@/components/ui/screen";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { appendSentNotificationForMessage } from "@/lib/notification-thread";
import { decideAuthRoute } from "@/lib/auth-route";
import { dismissToChat } from "@/lib/chat-nav";
import { formatBytes } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  invalidateChatMedia,
  queryClient,
  queryKeys,
  useCachedData,
} from "@/lib/query";
import { shareIntentAvailable, materializeSharedAssets, useShareIntentValue } from "@/lib/share-intent-native";
import {
  clearSharedAssets,
  planSharedSend,
  sharedAssetsFromFiles,
  stashSharedAssets,
} from "@/lib/share-intent";
import { colors, radius } from "@/lib/theme";
import type { ChatRow } from "@/lib/types";
import { useKeyboardInset } from "@/lib/use-keyboard";
import { filterChatRows } from "@/lib/chat-search";
import {
  buildContactDirectory,
  resolveChatTitle,
} from "@/lib/contact-names";
import { cachedDeviceContacts } from "@/lib/device-contacts";
import { useChatPrefs } from "@/lib/local-prefs";
import { SearchField } from "@/components/ui/search-field";
import type { Contact } from "@ppipac/contracts";

/** A file's first glyph: the MIME is all the share sheet gives us. */
function glyphForMime(mime: string): IconName {
  const type = mime.toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return "document";
}

export default function ShareScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const keyboardInset = useKeyboardInset();
  const { t } = useI18n();
  const { status } = useAuth();
  const { shareIntent, resetShareIntent, error } = useShareIntentValue();
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const contactsQuery = useCachedData<Contact[]>(queryKeys.contacts);
  const { prefs } = useChatPrefs();
  const [query, setQuery] = useState("");
  const [busyChatId, setBusyChatId] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);

  const needle = query.trim();
  const visibleRows = useMemo(
    () =>
      filterChatRows(rows ?? [], query, {
        contacts: contactsQuery ?? [],
        prefs,
        deviceContacts: cachedDeviceContacts(),
      }),
    [contactsQuery, prefs, query, rows],
  );
  const contactDirectory = useMemo(
    () => buildContactDirectory(contactsQuery ?? []),
    [contactsQuery],
  );

  const assets = useMemo(
    () => sharedAssetsFromFiles(shareIntent.files),
    [shareIntent.files],
  );
  const plan = useMemo(
    () => planSharedSend({ text: shareIntent.text, assets }),
    [shareIntent.text, assets],
  );

  const close = useCallback(() => {
    clearSharedAssets();
    resetShareIntent();
    if (router.canGoBack()) router.back();
    else router.replace("/(app)");
  }, [resetShareIntent, router]);

  // Android's back button gets the same treatment as the close affordance:
  // drop the shared content instead of leaving an intent that reopens the
  // screen.
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => subscription.remove();
  }, [close]);

  const pick = useCallback(
    async (chatId: string) => {
      if (busyChatId || !plan.hasContent) return;
      setBusyChatId(chatId);
      setPickError(null);
      try {
        // Prepare files locally first so a failed copy does not leave the text
        // sent without the files the person meant to share with it.
        const prepared =
          plan.assets.length > 0
            ? await materializeSharedAssets(plan.assets)
            : [];
        if (plan.text !== null) {
          const saved = await api.sendMessage(chatId, { text: plan.text });
          appendSentNotificationForMessage(saved, { chatId });
          void queryClient.invalidateQueries({
            queryKey: queryKeys.messages(chatId),
          });
          void queryClient.invalidateQueries({ queryKey: queryKeys.chats });
          invalidateChatMedia(chatId);
        }
        if (prepared.length > 0) {
          stashSharedAssets(chatId, prepared);
        } else {
          clearSharedAssets();
        }
        resetShareIntent();
        // Reuse a conversation already below the share screen instead of
        // stacking a second copy; if there is none, this replaces the share
        // screen with the chat.
        dismissToChat(router, chatId);
      } catch (cause) {
        setPickError(
          cause instanceof Error
            ? cause.message
            : plan.text !== null
              ? t("share.textFailed")
              : t("share.fileFailed"),
        );
        setBusyChatId(null);
      }
    },
    [busyChatId, plan, resetShareIntent, router, t],
  );

  const openChat = useCallback(
    (id: string) => {
      void pick(id);
    },
    [pick],
  );

  const renderRow = useCallback(
    ({ item }: { item: ChatRow }) => (
      <ChatRowItem
        row={item}
        onOpen={openChat}
        contactDirectory={contactDirectory}
      />
    ),
    [contactDirectory, openChat],
  );

  const decision = decideAuthRoute(status, "app");
  if (decision.kind === "boot") return <BootScreen message={t("boot.opening")} />;
  if (decision.kind === "pending-share") {
    return <BootScreen message={t("boot.openingShare")} />;
  }
  if (decision.kind === "redirect") return <AuthRedirect href={decision.href} />;

  const canSend = plan.hasContent;
  const busyRow = busyChatId
    ? (rows ?? []).find((row) => row.chat.id === busyChatId)
    : undefined;
  const busyTitle = busyRow
    ? (resolveChatTitle(
        busyRow.chat,
        contactDirectory,
        cachedDeviceContacts(),
      ) ?? t("chat.conversationFallback"))
    : null;
  const fileCountLabel = t(
    plan.assets.length === 1 ? "share.fileOne" : "share.fileOther",
    { count: plan.assets.length },
  );
  const summary = !canSend
    ? t("share.nothingToSend")
    : plan.text !== null && plan.assets.length > 0
      ? t("share.textFilesPickChat", { files: fileCountLabel })
      : plan.text !== null
        ? t("share.textPickChat")
        : t("share.filesPickChat", { files: fileCountLabel });
  const textPreview =
    plan.text === null
      ? null
      : plan.text.length > 240
        ? `${plan.text.slice(0, 240)}…`
        : plan.text;

  return (
    <Screen edges={["top", "bottom"]} style={styles.screen}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <AppText variant="title">{t("share.title")}</AppText>
          <AppText variant="micro">{summary}</AppText>
        </View>
        <IconButton icon="close" label={t("share.cancel")} onPress={close} />
      </View>

      {!shareIntentAvailable || error || pickError ? (
        <View style={styles.notices}>
          {!shareIntentAvailable ? (
            <Notice tone="plain">{t("share.unavailable")}</Notice>
          ) : null}
          {error ? <Notice tone="danger">{error}</Notice> : null}
          {pickError ? <Notice tone="danger">{pickError}</Notice> : null}
        </View>
      ) : null}

      {textPreview !== null ? (
        <View style={styles.textPreview}>
          <Notice tone="plain">
            {t("share.sharedText", { text: textPreview })}
          </Notice>
        </View>
      ) : null}

      {plan.assets.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.files}
          style={styles.filesScroll}
        >
          {plan.assets.map((asset, index) => (
            <View key={`${asset.uri}:${index}`} style={styles.fileChip}>
              <View style={styles.fileGlyph}>
                <Icon
                  name={glyphForMime(asset.type)}
                  size={18}
                  color={colors.text}
                />
              </View>
              <View style={styles.fileBody}>
                <AppText variant="micro" color={colors.text} numberOfLines={1}>
                  {asset.name}
                </AppText>
                <AppText variant="micro" numberOfLines={1}>
                  {asset.size !== undefined
                    ? formatBytes(asset.size)
                    : asset.type}
                </AppText>
              </View>
            </View>
          ))}
        </ScrollView>
      ) : null}

      {!canSend ? (
        <View style={styles.empty}>
          <EmptyState
            title={t("share.nothingSharedTitle")}
            body={t("share.nothingSharedBody")}
            action={
              <TextButton onPress={close} color={colors.moss}>
                {t("share.backToPpipac")}
              </TextButton>
            }
          />
        </View>
      ) : null}

      {busyChatId ? (
        <AppText variant="micro" style={styles.busy}>
          {busyTitle
            ? plan.text !== null
              ? t("share.sendingTo", { title: busyTitle })
              : t("share.preparingFor", { title: busyTitle })
            : plan.text !== null
              ? t("share.sending")
              : t("share.preparingFile")}
        </AppText>
      ) : null}

      {canSend ? (
        <View style={styles.listArea}>
          <AppText variant="section" style={styles.section}>
            {t("share.sendTo")}
          </AppText>
          {rows === undefined ? (
            <AppText variant="micro" style={styles.loading}>
              {t("share.loadingChats")}
            </AppText>
          ) : (
            <>
              <SearchField
                value={query}
                onChangeText={setQuery}
                placeholder={t("chat.searchPlaceholder")}
                accessibilityLabel={t("chat.searchPlaceholder")}
                clearLabel={t("chat.clearSearch")}
                style={styles.searchField}
              />
              <FlashList
                data={visibleRows}
                keyExtractor={(row) => row.chat.id}
                renderItem={renderRow}
                style={styles.list}
                contentContainerStyle={{
                  paddingBottom: insets.bottom + keyboardInset + 24,
                }}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                showsVerticalScrollIndicator={false}
                ListEmptyComponent={
                  needle ? (
                    <EmptyState
                      title={t("share.noMatchTitle", { query: needle })}
                      body={t("share.noMatchBody")}
                    />
                  ) : (
                    <EmptyState
                      title={t("share.noChatsTitle")}
                      body={t("share.noChatsBody")}
                    />
                  )
                }
              />
            </>
          )}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.paper },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 8,
  },
  headerText: { flex: 1, gap: 2 },
  notices: { paddingHorizontal: 20, paddingTop: 8, gap: 8 },
  textPreview: { paddingHorizontal: 20, paddingTop: 8 },
  filesScroll: { flexGrow: 0 },
  files: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  fileChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 52,
    maxWidth: 260,
    paddingLeft: 6,
    paddingRight: 12,
    borderRadius: 12,
    backgroundColor: colors.raised,
  },
  fileGlyph: {
    width: 36,
    height: 36,
    borderRadius: radius.control,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  fileBody: { flex: 1, minWidth: 0, gap: 1 },
  empty: { flex: 1, paddingHorizontal: 20, paddingTop: 12, gap: 12 },
  busy: { paddingHorizontal: 20, paddingBottom: 4 },
  listArea: { flex: 1 },
  section: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 },
  searchField: { marginHorizontal: 20, marginBottom: 8 },
  list: { flex: 1 },
  loading: { paddingHorizontal: 20, paddingVertical: 12 },
});
