/**
 * Where a file shared from another app lands: the file (or files) on top, the
 * chat it should go to below. Picking a chat parks the prepared assets for
 * that chat's composer and opens the conversation; cancelling drops them.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { BackHandler, ScrollView, StyleSheet, View } from "react-native";
import { Redirect, useRouter } from "expo-router";
import { FlashList } from "@shopify/flash-list";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ChatRowItem } from "@/components/chat-row";
import { BootScreen } from "@/components/boot-screen";
import { AppText } from "@/components/ui/app-text";
import { IconButton, TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon, type IconName } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Screen } from "@/components/ui/screen";
import { useAuth } from "@/lib/auth";
import { formatBytes } from "@/lib/format";
import { queryKeys, useCachedData } from "@/lib/query";
import { shareIntentAvailable, materializeSharedAssets, useShareIntentValue } from "@/lib/share-intent-native";
import { sharedAssetsFromFiles, stashSharedAssets } from "@/lib/share-intent";
import { colors, radius } from "@/lib/theme";
import type { ChatRow } from "@/lib/types";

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
  const { status } = useAuth();
  const { shareIntent, resetShareIntent, error } = useShareIntentValue();
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const [busyChatId, setBusyChatId] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);

  const assets = useMemo(
    () => sharedAssetsFromFiles(shareIntent.files),
    [shareIntent.files],
  );
  const sharedText = shareIntent.text?.trim() ?? "";

  const close = useCallback(() => {
    resetShareIntent();
    if (router.canGoBack()) router.back();
    else router.replace("/(app)");
  }, [resetShareIntent, router]);

  // Android's back button gets the same treatment as the close affordance:
  // drop the shared files instead of leaving an intent that reopens the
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
      if (busyChatId || assets.length === 0) return;
      setBusyChatId(chatId);
      setPickError(null);
      try {
        const prepared = await materializeSharedAssets(assets);
        stashSharedAssets(chatId, prepared);
        resetShareIntent();
        router.replace({
          pathname: "/(app)/chat/[id]",
          params: { id: chatId },
        });
      } catch (cause) {
        setPickError(
          cause instanceof Error
            ? cause.message
            : "The shared file could not be prepared.",
        );
        setBusyChatId(null);
      }
    },
    [assets, busyChatId, resetShareIntent, router],
  );

  const openChat = useCallback(
    (id: string) => {
      void pick(id);
    },
    [pick],
  );

  const renderRow = useCallback(
    ({ item }: { item: ChatRow }) => (
      <ChatRowItem row={item} onOpen={openChat} />
    ),
    [openChat],
  );

  if (status === "booting") return <BootScreen message="Opening…" />;
  if (status === "needs_setup") return <Redirect href="/setup" />;
  if (status === "restore_failed") return <Redirect href="/" />;
  if (status === "signed_out") return <Redirect href="/(auth)/login" />;
  if (status === "locked") return <Redirect href="/(auth)/unlock" />;

  const canSend = assets.length > 0;
  const busyTitle = busyChatId
    ? (rows ?? []).find((row) => row.chat.id === busyChatId)?.chat.title
    : null;

  return (
    <Screen edges={["top", "bottom"]} style={styles.screen}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <AppText variant="title">Share to ppipac</AppText>
          <AppText variant="micro">
            {canSend
              ? `${assets.length === 1 ? "1 file" : `${assets.length} files`} · pick a chat`
              : "Nothing to send"}
          </AppText>
        </View>
        <IconButton icon="close" label="Cancel share" onPress={close} />
      </View>

      {!shareIntentAvailable || error || pickError ? (
        <View style={styles.notices}>
          {!shareIntentAvailable ? (
            <Notice tone="plain">
              This app build cannot receive shares yet. Update ppipac, then
              share again.
            </Notice>
          ) : null}
          {error ? <Notice tone="danger">{error}</Notice> : null}
          {pickError ? <Notice tone="danger">{pickError}</Notice> : null}
        </View>
      ) : null}

      {canSend ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.files}
          style={styles.filesScroll}
        >
          {assets.map((asset, index) => (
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
      ) : (
        <View style={styles.empty}>
          {sharedText ? (
            <Notice tone="plain">
              {`Shared text: ${sharedText.slice(0, 240)}`}
            </Notice>
          ) : null}
          <EmptyState
            title={sharedText ? "Text cannot be sent yet" : "Nothing was shared"}
            body={
              sharedText
                ? "ppipac can send shared files into a chat. Paste the text into the composer instead."
                : "Open another app, share a file, and choose ppipac."
            }
            action={
              <TextButton onPress={close} color={colors.moss}>
                Back to ppipac
              </TextButton>
            }
          />
        </View>
      )}

      {busyChatId ? (
        <AppText variant="micro" style={styles.busy}>
          {busyTitle ? `Preparing for ${busyTitle}…` : "Preparing the file…"}
        </AppText>
      ) : null}

      {canSend ? (
        <View style={styles.listArea}>
          <AppText variant="section" style={styles.section}>
            Send to
          </AppText>
          {rows === undefined ? (
            <AppText variant="micro" style={styles.loading}>
              Loading chats…
            </AppText>
          ) : (
            <FlashList
              data={rows}
              keyExtractor={(row) => row.chat.id}
              renderItem={renderRow}
              contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              ListEmptyComponent={
                <EmptyState
                  title="No chats yet"
                  body="Connect a source or start a direct chat first."
                />
              }
            />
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
  loading: { paddingHorizontal: 20, paddingVertical: 12 },
});
