import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { FlashList } from "@shopify/flash-list";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { ChatRowItem } from "@/components/chat-row";
import { AddAppsLauncher } from "@/components/add-apps";
import { DriveBackupCard } from "@/components/drive-backup-card";
import { FabMenu } from "@/components/fab-menu";
import { GenZPrompt } from "@/components/gen-z-prompt";
import { NotificationLevelSheet } from "@/components/notification-level-sheet";
import { OfflineBanner } from "@/components/offline-banner";
import { ScheduleSheet } from "@/components/schedule-sheet";
import { TabSwipe } from "@/components/tab-swipe";
import { AppText } from "@/components/ui/app-text";
import { SearchField } from "@/components/ui/search-field";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonBlock } from "@/components/ui/skeleton";
import { api, describeError } from "@/lib/api";
import { openChat as openChatRoute } from "@/lib/chat-nav";
import { openAssistantChat } from "@/lib/assistant";
import { normalizeChat } from "@/lib/beta";
import { reelsEntryVisible } from "@/lib/experimental-instagram";
import { useChatPrefs, useDevicePrefs, useDrafts } from "@/lib/local-prefs";
import { applyChatLeft, canLeaveGroup, planLeaveGroup } from "@/lib/leave-group";
import { applyReadChats, planMarkAllRead } from "@/lib/mark-all-read";
import {
  compareChatRows,
  normalizeChatRows,
  upsertChatRow,
} from "@/lib/message-cache";
import { offlineCopy, offlineEmptyCopy } from "@/lib/offline";
import { clearChatNotification } from "@/lib/notification-thread";
import {
  effectiveNotificationLevel,
  notificationLevelLabelKey,
} from "@/lib/notification-level";
import {
  queryClient,
  queryKeys,
  scheduleQueryCacheSave,
  useCachedData,
} from "@/lib/query";
import { useRealtime } from "@/lib/realtime";
import { isSmsEnabled } from "@/lib/sms";
import {
  isWhatsAppDown,
  isWhatsAppLinked,
  whatsappUiState,
} from "@/lib/whatsapp-status";
import { updateChat } from "@/lib/sync";
import { useAccounts, useSources } from "@/lib/use-beta";
import { useOffline } from "@/lib/use-offline";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { useKeyboardInset } from "@/lib/use-keyboard";
import { appearanceMode, chromeTokens, colors, fonts, scheme, variant } from "@/lib/theme";
import { modeChromeOverrides, showsSourceTag } from "@/lib/variant-style";
import { motion } from "@/lib/motion";
import type { ChatRow, Source } from "@/lib/types";
import type { Contact, WhatsAppStatus } from "@ppipac/contracts";
import { chatMatchesQuery } from "@/lib/chat-search";
import {
  buildContactDirectory,
  resolveChatTitle,
} from "@/lib/contact-names";
import { cachedDeviceContacts } from "@/lib/device-contacts";
import { isSnoozed } from "@/lib/scheduling";

type Filter = "all" | "unread" | "archived" | "starred" | "snoozed";

const FILTER_LABELS: Record<Filter, TranslationKey> = {
  all: "chat.filterAll",
  unread: "chat.filterUnread",
  archived: "chat.filterArchived",
  starred: "chat.filterStarred",
  snoozed: "chat.filterSnoozed",
};

function SkeletonRows() {
  const { t } = useI18n();
  return (
    <View accessibilityLabel={t("chat.loading")} accessibilityRole="progressbar">
      {[0, 1, 2, 3, 4, 5, 6].map((index) => (
        <View key={index} style={styles.skeletonRow}>
          <SkeletonBlock
            radiusValue={19}
            delay={index * 35}
            style={styles.skeletonAvatar}
          />
          <View style={styles.skeletonBody}>
            <SkeletonBlock
              radiusValue={1}
              delay={index * 35 + 70}
              style={[styles.skeletonBar, { width: "38%" }]}
            />
            <SkeletonBlock
              radiusValue={1}
              delay={index * 35}
              style={[styles.skeletonBar, { width: "76%" }]}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

function Separator() {
  // WhatsApp has no hairline between inbox rows; the gap is pure list surface.
  if (!variant["row.divider"]) return null;
  return <View style={styles.separator} />;
}

/** Stable props for `FlashList`: a new identity per render re-renders every row. */
const rowKey = (item: ChatRow) => item.chat.id;

/**
 * Shared empty label list. `prefs[id]?.labels ?? []` built a new array on every
 * render, which defeats `ChatRowItem`'s `memo` for every pinned or unlabelled
 * chat at once.
 */
const NO_LABELS: string[] = [];

/** WhatsApp's own chrome over the measured tokens; empty in every other mode. */
const modeChrome = modeChromeOverrides(appearanceMode.id, scheme);
const chipInk = chromeTokens.chipInk;
const chipActiveInk = modeChrome.chipActiveInk ?? chromeTokens.chipActiveInk;

export default function ChatListScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  /** Android keeps the IME out of the window when edge-to-edge; 0 on iOS. */
  const keyboardInset = useKeyboardInset();
  const realtime = useRealtime();
  const { offline, retry: probeConnection } = useOffline();
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const contactsQuery = useCachedData<Contact[]>(queryKeys.contacts);
  const { accounts, supported, refetch: refetchAccounts } = useAccounts();
  const { sources } = useSources();
  const { prefs, setPin } = useChatPrefs();
  const devicePrefs = useDevicePrefs();
  const showReelsEntry = reelsEntryVisible(
    devicePrefs.experimentalInstagramFeed,
    accounts,
  );
  const drafts = useDrafts();
  const dialog = useDialog();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [actionRow, setActionRow] = useState<ChatRow | null>(null);
  const [levelRow, setLevelRow] = useState<ChatRow | null>(null);
  const [snoozeRow, setSnoozeRow] = useState<ChatRow | null>(null);
  const [snoozeBusy, setSnoozeBusy] = useState(false);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [addAppsOpen, setAddAppsOpen] = useState(false);
  const [assistantError, setAssistantError] = useState<string | null>(null);
  const [fabOpen, setFabOpen] = useState(false);
  /** This phone is the SMS gateway; refreshed after returning from setup. */
  const [smsConnected, setSmsConnected] = useState(false);
  /** Result of the last "Mark all as read", shown under the header. */
  const [markAllStatus, setMarkAllStatus] = useState<{
    tone: "signal" | "danger";
    text: string;
  } | null>(null);

  const reducedMotion = useReducedMotion();
  /** One driver for the first-load row entrance; later mounts see 1. */
  const entrance = useSharedValue(reducedMotion ? 1 : 0);
  const entranceStarted = useRef(false);
  const skeletonOpacity = useSharedValue(1);
  const [skeletonMounted, setSkeletonMounted] = useState(rows === undefined);

  /** The skeleton is for the first fetch only, not for an offline failure. */
  const initialLoading =
    rows === undefined && !(realtime.phase === "offline" || reloadToken > 0);

  // Fade the placeholder out instead of swapping it for rows in one frame.
  useEffect(() => {
    if (initialLoading || !skeletonMounted) return;
    if (reducedMotion) {
      skeletonOpacity.value = 0;
      setSkeletonMounted(false);
      return;
    }
    skeletonOpacity.value = withTiming(
      0,
      { duration: motion.duration.quick, easing: motion.easing.in },
      (finished) => {
        if (finished) runOnJS(setSkeletonMounted)(false);
      },
    );
  }, [initialLoading, reducedMotion, skeletonMounted, skeletonOpacity]);

  // Start the staggered entrance once, when the first page of rows exists.
  useEffect(() => {
    if (rows === undefined || entranceStarted.current) return;
    entranceStarted.current = true;
    if (reducedMotion) {
      entrance.value = 1;
      return;
    }
    entrance.value = withTiming(1, {
      duration: motion.duration.entrance,
      easing: motion.easing.out,
    });
  }, [entrance, reducedMotion, rows]);

  const skeletonStyle = useAnimatedStyle(() => ({
    opacity: skeletonOpacity.value,
  }));

  // Snoozes expire on the device clock; re-render so a due chat returns.
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // The FAB sits at the bottom edge, which the IME covers on edge-to-edge
  // Android. Fold its speed-dial when the keyboard opens so it does not
  // reappear already expanded. `keyboardInset` is 0 on iOS, so nothing moves.
  useEffect(() => {
    if (keyboardInset > 0) setFabOpen(false);
  }, [keyboardInset]);

  // The SMS tile/section reflects this phone's gateway state; setup is a
  // pushed screen, so refresh whenever the inbox is focused again.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void isSmsEnabled().then((value) => {
        if (active) setSmsConnected(value);
      });
      return () => {
        active = false;
      };
    }, []),
  );

  const accountNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts) map.set(account.id, account.display_name);
    return map;
  }, [accounts]);

  const contactDirectory = useMemo(
    () => buildContactDirectory(contactsQuery ?? []),
    [contactsQuery],
  );

  /** Distinct chat sources; a row shows its source tag only when there is more than one. */
  const sourceCount = useMemo(() => {
    const seen = new Set<string>();
    for (const row of rows ?? []) seen.add(row.chat.source);
    return seen.size;
  }, [rows]);

    const unreadTotal = useMemo(
      () =>
        (rows ?? []).reduce(
          (sum, row) =>
            !row.chat.muted &&
            !isSnoozed(row.chat, nowMs) &&
            row.chat.unread_count > 0
              ? sum + 1
              : sum,
          0,
        ),
      [nowMs, rows],
    );

  const snoozedTotal = useMemo(
    () => (rows ?? []).filter((row) => isSnoozed(row.chat, nowMs)).length,
    [nowMs, rows],
  );

  const visible = useMemo(() => {
    const source = rows ?? [];
    const contacts = contactsQuery ?? [];
    const deviceContacts = cachedDeviceContacts();
    const needle = query.trim().toLowerCase();
    const matching = source.filter((row) => {
      const snoozed = isSnoozed(row.chat, nowMs);
      if (filter === "snoozed") {
        if (!snoozed) return false;
      } else if (snoozed) {
        // Snoozed chats leave the inbox; the Snoozed tab keeps them reachable.
        return false;
      }
      if (
        filter === "unread" &&
        (row.chat.muted || row.chat.unread_count === 0)
      ) {
        return false;
      }
      if (filter === "archived" && !row.chat.archived) return false;
      if (filter === "starred" && !prefs[row.chat.id]?.starred) return false;
      if (!needle) return true;
      // Free-text search matches the chat's own identity, contacts, labels and
      // (unmuted) preview. Connected account display names and source labels
      // are deliberately excluded: matching them made typing your own profile
      // name list every chat on that account.
      return chatMatchesQuery(row, query, {
        contacts,
        prefs,
        deviceContacts,
      });
    });

    // Pinned chats stay on top; everything else follows the inbox order
    // (newest activity first, so a chat cannot fall behind its own timestamp).
    // A pin made in ppipac lives in local prefs; one made on the phone arrives
    // as `chat.pinned` from the WhatsApp bridge.
    const isPinned = (row: ChatRow) =>
      Boolean(prefs[row.chat.id]?.pinned || row.chat.pinned);
    return [...matching].sort((a, b) => {
      const pinnedA = isPinned(a) ? 1 : 0;
      const pinnedB = isPinned(b) ? 1 : 0;
      if (pinnedA !== pinnedB) return pinnedB - pinnedA;
      return compareChatRows(a, b);
    });
  }, [
    contactsQuery,
    filter,
    nowMs,
    prefs,
    query,
    rows,
  ]);

  const openChat = useCallback(
    (id: string) => {
      setFabOpen(false);
      openChatRoute(router, id);
    },
    [router],
  );

  /**
   * Memoised `renderItem`. It used to be an inline arrow, so every re-render of
   * the inbox (a 30 s snooze tick, a typing event, the Android keyboard inset,
   * a draft keystroke) made FlashList re-render every mounted row, and each row
   * carries an avatar, a staggered animated style and an SVG glyph. That is what
   * turned a flick into a freeze.
   */
  const renderRow = useCallback(
    ({ item, index }: { item: ChatRow; index: number }) => {
      const local = prefs[item.chat.id] ?? {};
      return (
        <ChatRowItem
          row={item}
          onOpen={openChat}
          onLongPress={setActionRow}
          accountName={
            item.chat.account_id ? (accountNames.get(item.chat.account_id) ?? null) : null
          }
          starred={Boolean(local.starred)}
          pinned={Boolean(local.pinned || item.chat.pinned)}
          draft={drafts[item.chat.id] ?? ""}
          labels={local.labels ?? NO_LABELS}
          contactDirectory={contactDirectory}
          showSource={showsSourceTag(appearanceMode.id, sourceCount)}
          entrance={entrance}
          entranceIndex={index}
        />
      );
    },
    [
      accountNames,
      contactDirectory,
      sourceCount,
      drafts,
      entrance,
      openChat,
      prefs,
    ],
  );

  /** The bottom padding follows the insets and the IME; keep one object per value. */
  const listContentStyle = useMemo(
    () => ({ paddingBottom: insets.bottom + keyboardInset + 128 }),
    [insets.bottom, keyboardInset],
  );

  const openSource = useCallback(
    (source: Source) => {
      if (source === "sms") {
        // SMS has no bridge credentials: the setup screen owns permissions,
        // the gateway registration and history import.
        router.push("/(app)/sms-setup");
        return;
      }
      router.push(
        source === "whatsapp"
          ? "/(app)/connect"
          : { pathname: "/(app)/accounts", params: { source } },
      );
    },
    [router],
  );

  /**
   * clip pal is a reserved account, not a screen: opening it means opening a
   * normal 1:1 room. A failure is one line here instead of a page that
   * pretends to be the assistant.
   */
  const openAssistant = useCallback(async () => {
    setAssistantError(null);
    if (offline) {
      setAssistantError(offlineCopy("create-chat"));
      return;
    }
    try {
      const id = await openAssistantChat();
      openChatRoute(router, id);
    } catch (cause) {
      setAssistantError(describeError(cause));
    }
  }, [offline, router]);

  /**
   * Pin in both places: local prefs keep the row on top even offline, and the
   * server keeps the pin for the next device (or if WhatsApp synced it).
   */
  const setPinned = useCallback(
    (row: ChatRow, pinned: boolean) => {
      setPin(row.chat.id, pinned);
      void api
        .updateChat(row.chat.id, { pinned })
        .then((updated) => {
          const chat = normalizeChat(updated);
          if (chat) updateChat(chat);
        })
        .catch(() => {
          // The local pin above already reorders the inbox; a failed server
          // write must not undo it.
        });
    },
    [setPin],
  );

  const snooze = useCallback(async (row: ChatRow, at: Date) => {
    setSnoozeBusy(true);
    setActionError(null);
    try {
      const updated = normalizeChat(await api.snoozeChat(row.chat.id, at.toISOString()));
      if (updated) updateChat(updated);
    } catch (cause) {
      setActionError(describeError(cause));
    } finally {
      setSnoozeBusy(false);
      setSnoozeRow(null);
    }
  }, []);

  const unsnooze = useCallback(async (row: ChatRow) => {
    setSnoozeBusy(true);
    setActionError(null);
    try {
      const updated = normalizeChat(await api.unsnoozeChat(row.chat.id));
      if (updated) updateChat(updated);
    } catch (cause) {
      setActionError(describeError(cause));
    } finally {
      setSnoozeBusy(false);
    }
  }, []);

  /**
   * Leave a group: remove the row optimistically, ask the server (which asks
   * the bridge first), and put the row back with the bridge's reason if the
   * network refuses.
   */
  const leaveGroup = useCallback(async (row: ChatRow) => {
    const id = row.chat.id;
    setLeaveBusy(true);
    setActionError(null);
    queryClient.setQueryData<ChatRow[]>(queryKeys.chats, (current) =>
      applyChatLeft(current ?? [], id),
    );
    scheduleQueryCacheSave();
    try {
      await api.leaveGroup(id);
      queryClient.removeQueries({ queryKey: queryKeys.messages(id) });
      queryClient.removeQueries({ queryKey: queryKeys.chat(id) });
      setActionRow(null);
    } catch (cause) {
      queryClient.setQueryData<ChatRow[]>(queryKeys.chats, (current) =>
        upsertChatRow(current ?? [], row.chat, row.last_message ?? null),
      );
      scheduleQueryCacheSave();
      setActionError(describeError(cause));
      setActionRow(row);
    } finally {
      setLeaveBusy(false);
    }
  }, []);

  const confirmLeave = useCallback(
    (row: ChatRow) => {
      dialog.show(
        planLeaveGroup(row.chat, () => {
          void leaveGroup(row);
        }),
      );
    },
    [dialog, leaveGroup],
  );

  /**
   * Clear unread counters everywhere. The server sends no read receipt to any
   * network and answers with the chats it cleared, so the inbox updates in
   * place; `chat.updated` events from other devices arrive through realtime.
   */
  const markAllRead = useCallback(async () => {
    setMarkAllStatus(null);
    try {
      const response = await api.markAllRead();
      const updated = response.chats.flatMap((raw) => {
        const chat = normalizeChat(raw);
        return chat ? [chat] : [];
      });
      queryClient.setQueryData<ChatRow[]>(queryKeys.chats, (current) =>
        applyReadChats(current ?? [], updated),
      );
      for (const chat of updated) {
        queryClient.setQueryData(queryKeys.chat(chat.id), chat);
        void clearChatNotification(chat.id);
      }
      setMarkAllStatus({
        tone: "signal",
        text:
          updated.length === 0
            ? t("chat.nothingWasUnread")
            : updated.length === 1
              ? t("chat.markedReadOne")
              : t("chat.markedReadOther", { count: updated.length }),
      });
    } catch (cause) {
      setMarkAllStatus({ tone: "danger", text: describeError(cause) });
    }
  }, [t]);

  const confirmMarkAllRead = useCallback(() => {
    dialog.show(planMarkAllRead(() => void markAllRead()));
  }, [dialog, markAllRead]);

  // The success line is a receipt, not a banner: it goes away by itself.
  useEffect(() => {
    if (!markAllStatus) return;
    const timer = setTimeout(() => setMarkAllStatus(null), 4_000);
    return () => clearTimeout(timer);
  }, [markAllStatus]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const [chats, whatsapp] = await Promise.all([
        api.chats({ include_snoozed: true }),
        api.whatsappStatus().catch(() => null),
      ]);
      queryClient.setQueryData(queryKeys.chats, normalizeChatRows(chats.chats));
      if (whatsapp) {
        queryClient.setQueryData<WhatsAppStatus>(queryKeys.whatsapp, whatsapp);
      }
      refetchAccounts();
      setReloadToken((value) => value + 1);
    } catch (cause) {
      setRefreshError(describeError(cause));
    } finally {
      setRefreshing(false);
    }
  }, [refetchAccounts]);

  /**
   * Probe first, so a tap on "Try again" while the phone is still offline does
   * not throw a second scary failure at the person; the banner's state is the
   * answer to "is it back?".
   */
  const reconnect = useCallback(async () => {
    if (await probeConnection()) await refresh();
  }, [probeConnection, refresh]);

  const whatsapp = realtime.whatsapp;
  const whatsappUi = whatsappUiState(whatsapp);
  const bridgeDown = whatsapp !== null && isWhatsAppDown(whatsapp);
  const whatsappReconnecting =
    whatsapp !== null && whatsappUi === "reconnecting";
  const accountError = accounts.find((account) => account.status === "error");

  const header = (
    <View style={styles.header}>
      {variant["header.kind"] === "title" ? (
        /*
         * WhatsApp's inbox is a wordmark, not a search field: the title sits on
         * the left, and search is a screen behind an icon. The camera icon is
         * deliberately absent — ppipac has no status camera, and a glyph that
         * cannot do anything would lie.
         */
        <View style={styles.titleRow}>
          <AppText
            numberOfLines={1}
            style={styles.wordmark}
            accessibilityRole="header"
          >
            {appearanceMode.name}
          </AppText>
          <View style={styles.titleActions}>
            <IconButton
              icon="search"
              label={t("chat.searchAllMessages")}
              size={20}
              color={colors.mutedStrong}
              onPress={() => router.push("/(app)/search")}
              style={styles.titleButton}
            />
            <IconButton
              icon="settings"
              label={t("nav.settings")}
              size={20}
              color={colors.mutedStrong}
              onPress={() => router.push("/(app)/settings")}
              style={styles.titleButton}
            />
          </View>
        </View>
      ) : (
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder={t("chat.searchPlaceholder")}
          accessibilityLabel={t("chat.searchPlaceholder")}
          clearLabel={t("chat.clearSearch")}
          onLeadingPress={() => router.push("/(app)/search")}
          leadingPressLabel={t("chat.searchAllMessages")}
          leadingPressHint={t("chat.searchHint")}
          trailing={
            <IconButton
              icon="settings"
              label={t("nav.settings")}
              size={19}
              color={colors.moss}
              onPress={() => router.push("/(app)/settings")}
              style={styles.searchButton}
            />
          }
          style={styles.searchPill}
        />
      )}

      <OfflineBanner style={styles.offlineBanner} />

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filters}
        accessibilityRole="tablist"
      >
        {(["all", "unread", "archived", "starred", "snoozed"] as const).map((value) => {
          const active = filter === value;
          const badge =
            value === "unread" ? unreadTotal : value === "snoozed" ? snoozedTotal : 0;
          return (
            <Pressable
              key={value}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setFilter(value)}
              style={({ pressed }) => [
                styles.filter,
                active ? styles.filterActive : null,
                pressed ? { opacity: 0.7 } : null,
              ]}
            >
              <AppText
                variant="body"
                color={active ? chipActiveInk : chipInk}
                style={styles.filterLabel}
              >
                {t(FILTER_LABELS[value])}
              </AppText>
              {badge > 0 ? (
                <AppText
                  variant="micro"
                  color={active ? chromeTokens.chipActiveInk : colors.signal}
                >
                  {badge}
                </AppText>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>

      {whatsappReconnecting ? (
        <View style={styles.bridgeNotice}>
          <Notice tone="offline">{t("chat.whatsappReconnecting")}</Notice>
        </View>
      ) : null}

      {bridgeDown ? (
        <View style={styles.bridgeNotice}>
          <Notice
            tone={whatsappUi === "error" ? "danger" : "warn"}
            action={
              <TextButton onPress={() => router.push("/(app)/connect")} color={colors.ink}>
                {t("chat.connect")}
              </TextButton>
            }
          >
            {whatsappUi === "pairing"
              ? t("chat.whatsappPairing")
              : whatsappUi === "error"
                ? (whatsapp?.last_error ?? t("chat.bridgeError"))
                : t("chat.whatsappDisconnected")}
          </Notice>
        </View>
      ) : null}

      {accountError ? (
        <View style={styles.bridgeNotice}>
          <Notice
            tone="danger"
            action={
              <TextButton
                onPress={() => router.push("/(app)/accounts")}
                color={colors.ink}
              >
                {t("chat.fix")}
              </TextButton>
            }
          >
            {t("chat.accountError", {
              name: accountError.display_name,
              error: accountError.last_error ?? t("chat.bridgeErrorFallback"),
            })}
          </Notice>
        </View>
      ) : null}
    </View>
  );

  const empty = () => {
    /*
     * Offline, an empty list is only a statement about the cache. It must not
     * borrow "No conversations yet." from the online empty state: the account
     * may be full and this device simply has not stored anything from it.
     */
    const offlineEmpty = offlineEmptyCopy();
    const offlineBlank = () => (
      <View style={styles.emptyWrap}>
        <EmptyState
          title={offlineEmpty.title}
          body={offlineEmpty.body}
          action={
            <Button variant="outline" onPress={() => void reconnect()} loading={refreshing}>
              {t("common.tryAgain")}
            </Button>
          }
        />
      </View>
    );

    if (rows === undefined) {
      if (offline) return offlineBlank();
      if (realtime.phase === "offline" || reloadToken > 0) {
        return (
          <View style={styles.emptyWrap}>
            <EmptyState
              title={t("chat.loadFailedTitle")}
              body={
                refreshError ?? t("chat.serverUnreachableBody")
              }
              action={
                <Button variant="outline" onPress={() => void refresh()} loading={refreshing}>
                  {t("common.tryAgain")}
                </Button>
              }
            />
            {refreshError ? <Notice tone="danger">{refreshError}</Notice> : null}
          </View>
        );
      }
      return null;
    }

    if (rows.length === 0) {
      if (offline) return offlineBlank();
      return (
        <EmptyState
          title={t("chat.noChatsTitle")}
          body={t("chat.noChatsBody")}
          action={
            <Button variant="signal" onPress={() => router.push("/(app)/accounts")}>
              {t("chat.connectSource")}
            </Button>
          }
        />
      );
    }

    return (
      <EmptyState
        title={
          filter === "unread"
            ? t("chat.nothingUnread")
            : filter === "archived"
              ? t("chat.nothingArchived")
              : filter === "starred"
                ? t("chat.nothingStarred")
                : filter === "snoozed"
                  ? t("chat.nothingSnoozed")
                  : t("chat.noMatches")
        }
        body={
          filter === "unread"
            ? t("chat.nothingUnreadBody")
            : filter === "archived"
              ? t("chat.nothingArchivedBody")
              : filter === "starred"
                ? t("chat.nothingStarredBody")
                : filter === "snoozed"
                  ? t("chat.nothingSnoozedBody")
                  : t("chat.noMatchesBody", { query: query.trim() })
        }
        action={
          <Button
            variant="outline"
            onPress={() => {
              setQuery("");
              setFilter("all");
            }}
          >
            {t("chat.clearFilters")}
          </Button>
        }
      />
    );
  };

  /** One list for both FAB shapes: the speed dial and the WhatsApp pencil menu. */
  const fabItems = [
    {
      key: "assistant",
      label: "clip pal",
      icon: "attach" as const,
      onPress: () => {
        setFabOpen(false);
        void openAssistant();
      },
    },
    {
      key: "new-chat",
      label: t("newChat.title"),
      icon: "chat" as const,
      onPress: () => {
        setFabOpen(false);
        router.push("/(app)/new-chat");
      },
    },
    {
      key: "apps",
      label: t("chat.connectSource"),
      icon: "server" as const,
      onPress: () => {
        setFabOpen(false);
        setAddAppsOpen(true);
      },
    },
    {
      key: "mark-all-read",
      label: t("chat.markAllRead"),
      icon: "checks" as const,
      onPress: () => {
        setFabOpen(false);
        confirmMarkAllRead();
      },
    },
    ...(showReelsEntry
      ? [
          {
            key: "reels",
            label: t("reels.open"),
            icon: "video" as const,
            onPress: () => {
              setFabOpen(false);
              router.push({
                pathname: "/(app)/experimental/instagram",
                params: { tab: "reels" },
              });
            },
          },
        ]
      : []),
  ];

  return (
    <TabSwipe current="messages">
    <Screen edges={["top"]} style={styles.inbox}>
      <GenZPrompt />
      {header}
      {markAllStatus ? (
        <View style={styles.inlineError}>
          <Notice
            tone={markAllStatus.tone}
            action={
              <TextButton onPress={() => setMarkAllStatus(null)} color={colors.ink}>
                {t("common.dismiss")}
              </TextButton>
            }
          >
            {markAllStatus.text}
          </Notice>
        </View>
      ) : null}
      {assistantError ? (
        <View style={styles.inlineError}>
          <Notice
            tone="danger"
            action={
              <TextButton onPress={() => setAssistantError(null)} color={colors.ink}>
                {t("common.dismiss")}
              </TextButton>
            }
          >
            {assistantError}
          </Notice>
        </View>
      ) : null}
      {refreshError && rows !== undefined && !offline ? (
        <View style={styles.inlineError}>
          <Notice tone="danger">{refreshError}</Notice>
        </View>
      ) : null}
      <View style={styles.listArea}>
        <FlashList
          data={visible}
          keyExtractor={rowKey}
          renderItem={renderRow}
          ItemSeparatorComponent={Separator}
          ListHeaderComponent={
            <DriveBackupCard
              hidden={filter !== "all" || Boolean(query.trim())}
              empty={rows?.length === 0 && !offline}
            />
          }
          ListEmptyComponent={empty}
          contentContainerStyle={listContentStyle}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refresh()}
              tintColor={colors.moss}
              colors={[colors.moss]}
              progressBackgroundColor={colors.paper}
            />
          }
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          style={styles.list}
          accessibilityLabel={t("nav.conversations")}
        />
        {skeletonMounted ? (
          <Animated.View
            style={[styles.skeletonOverlay, skeletonStyle]}
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <SkeletonRows />
          </Animated.View>
        ) : null}
      </View>

      <Sheet
        visible={Boolean(actionRow)}
        onClose={() => {
          setActionRow(null);
          setActionError(null);
        }}
      >
        <AppText variant="section" numberOfLines={1}>
          {actionRow
            ? (resolveChatTitle(
                actionRow.chat,
                contactDirectory,
                cachedDeviceContacts(),
              ) ?? t("nav.conversations"))
            : t("nav.conversations")}
        </AppText>
        <Rule />
        {actionRow ? (
          <>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const row = actionRow;
                setActionRow(null);
                if (row) openChat(row.chat.id);
              }}
              style={styles.actionRow}
            >
              <Icon name="chat" size={18} color={colors.ink} />
              <AppText variant="body">{t("chat.openConversation")}</AppText>
            </Pressable>
            <Rule />
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const row = actionRow;
                setActionRow(null);
                if (!row) return;
                const pinned = Boolean(
                  prefs[row.chat.id]?.pinned || row.chat.pinned,
                );
                setPinned(row, !pinned);
              }}
              style={styles.actionRow}
            >
              <Icon name="pin" size={18} color={colors.ink} />
              <AppText variant="body">
                {prefs[actionRow.chat.id]?.pinned || actionRow.chat.pinned
                  ? t("chat.unpin")
                  : t("chat.pinToTop")}
              </AppText>
            </Pressable>
            <Rule />
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const row = actionRow;
                setActionRow(null);
                if (row) setLevelRow(row);
              }}
              style={styles.actionRow}
            >
              <Icon
                name={
                  actionRow.chat &&
                  effectiveNotificationLevel(actionRow.chat) === "none"
                    ? "bellOff"
                    : "bell"
                }
                size={18}
                color={colors.ink}
              />
              <AppText variant="body">{t("notifications.title")}</AppText>
              <AppText variant="meta" style={styles.actionValue}>
                {t(
                  notificationLevelLabelKey(
                    effectiveNotificationLevel(actionRow.chat),
                  ),
                )}
              </AppText>
            </Pressable>
            <Rule />
            {isSnoozed(actionRow.chat, nowMs) ? (
              <Pressable
                accessibilityRole="button"
                disabled={snoozeBusy}
                onPress={() => {
                  const row = actionRow;
                  setActionRow(null);
                  if (row) void unsnooze(row);
                }}
                style={styles.actionRow}
              >
                <Icon name="clock" size={18} color={colors.ink} />
                <AppText variant="body">{t("chat.unsnooze")}</AppText>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                disabled={snoozeBusy}
                onPress={() => {
                  setSnoozeRow(actionRow);
                  setActionRow(null);
                }}
                style={styles.actionRow}
              >
                <Icon name="clock" size={18} color={colors.ink} />
                <AppText variant="body">{t("chat.snoozeEllipsis")}</AppText>
              </Pressable>
            )}
            <Rule />
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setActionRow(null);
                router.push("/(app)/scheduled");
              }}
              style={styles.actionRow}
            >
              <Icon name="clock" size={18} color={colors.ink} />
              <AppText variant="body">{t("chat.scheduledMessages")}</AppText>
            </Pressable>
            <Rule />
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setActionRow(null);
                router.push("/(app)/reminders");
              }}
              style={styles.actionRow}
            >
              <Icon name="bell" size={18} color={colors.ink} />
              <AppText variant="body">{t("reminders.title")}</AppText>
            </Pressable>
            {canLeaveGroup(actionRow.chat) ? (
              <>
                <Rule />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={leaveBusy ? t("chat.leavingGroup") : t("chat.leaveGroup")}
                  accessibilityState={{ disabled: leaveBusy, busy: leaveBusy }}
                  disabled={leaveBusy}
                  onPress={() => {
                    if (!leaveBusy) confirmLeave(actionRow);
                  }}
                  style={({ pressed }) => [
                    styles.actionRow,
                    pressed && !leaveBusy ? { opacity: 0.7 } : null,
                  ]}
                >
                  {leaveBusy ? (
                    <ActivityIndicator size="small" color={colors.danger} />
                  ) : (
                    <Icon name="logout" size={18} color={colors.danger} />
                  )}
                  <AppText variant="body" color={colors.danger}>
                    {leaveBusy ? t("chat.leaving") : t("chat.leaveGroup")}
                  </AppText>
                </Pressable>
              </>
            ) : null}
            <Rule />
          </>
        ) : null}
        {actionError ? <Notice tone="danger">{actionError}</Notice> : null}
      </Sheet>
      <NotificationLevelSheet
        visible={Boolean(levelRow)}
        chat={
          levelRow
            ? (rows?.find((row) => row.chat.id === levelRow.chat.id)?.chat ??
              levelRow.chat)
            : null
        }
        onClose={() => setLevelRow(null)}
      />
      <Sheet
        visible={addAppsOpen}
        onClose={() => setAddAppsOpen(false)}
        maxHeightRatio={0.72}
      >
        <AppText variant="section">{t("chat.connectSource")}</AppText>
        <AddAppsLauncher
          accounts={accounts}
          whatsappConnected={isWhatsAppLinked(whatsapp)}
          smsConnected={smsConnected}
          sources={sources}
          supported={supported}
          onPick={(source) => {
            setAddAppsOpen(false);
            openSource(source);
          }}
        />
      </Sheet>
      <ScheduleSheet
        visible={Boolean(snoozeRow)}
        onClose={() => setSnoozeRow(null)}
        title={t("chat.snoozeTitle")}
        subtitle={
          snoozeRow
            ? t("chat.snoozeHint", {
                title:
                  resolveChatTitle(
                    snoozeRow.chat,
                    contactDirectory,
                    cachedDeviceContacts(),
                  ) ?? t("chat.conversationFallback"),
              })
            : undefined
        }
        onPick={(at) => {
          const row = snoozeRow;
          if (row) void snooze(row, at);
        }}
      />
      {/* One action button in the bottom-right. WhatsApp mode draws its own
          pencil FAB (green, rounded square) over a short action stack; every
          other mode keeps the brass speed dial. While the IME is up the corner
          is covered, so the button steps aside instead of leaving a dead
          target under the keys. */}
      {keyboardInset > 0 ? null : appearanceMode.id === "whatsapp" ? (
        <View
          /* The dock below the stack already owns the bottom inset. */
          style={[styles.waFabWrap, { bottom: 18 }]}
          pointerEvents="box-none"
        >
          {fabOpen ? (
            <View style={styles.waFabMenu}>
              {fabItems.map((item) => (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  onPress={item.onPress}
                  style={({ pressed }) => [
                    styles.waFabItem,
                    pressed ? { opacity: 0.75 } : null,
                  ]}
                >
                  <Icon name={item.icon} size={18} color={colors.text} />
                  <AppText variant="body">{item.label}</AppText>
                </Pressable>
              ))}
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={fabOpen ? t("compose.close") : t("compose.open")}
            accessibilityState={{ expanded: fabOpen }}
            onPress={() => setFabOpen((value) => !value)}
            style={({ pressed }) => [
              styles.waFab,
              pressed ? { opacity: 0.88 } : null,
            ]}
          >
            <Icon
              name={fabOpen ? "close" : "edit"}
              size={24}
              color={modeChrome.fabInk ?? colors.accentInk}
            />
          </Pressable>
        </View>
      ) : (
        <FabMenu
          open={fabOpen}
          bottom={18}
          onToggle={() => setFabOpen((v) => !v)}
          items={fabItems}
        />
      )}
    </Screen>
    </TabSwipe>
  );
}

const styles = StyleSheet.create({
  inbox: { backgroundColor: chromeTokens.listColor },
  header: {
    backgroundColor: chromeTokens.listColor,
    paddingTop: 6,
    paddingBottom: 4,
  },
  /** WhatsApp's wordmark row: title left, two icons right, 14 dp inset. */
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
    paddingLeft: variant["row.inset"],
    paddingRight: 6,
  },
  wordmark: {
    flex: 1,
    fontFamily: fonts.uiBold,
    fontSize: 22,
    lineHeight: 27,
    letterSpacing: -0.2,
    /* WhatsApp dark paints it white; every other mode keeps its accent. */
    color: modeChrome.titleInk ?? colors.accent,
  },
  titleActions: { flexDirection: "row", alignItems: "center", gap: 4 },
  titleButton: { width: 44, height: 44 },
  searchPill: {
    marginHorizontal: variant["row.inset"],
  },
  searchButton: { width: 36, height: 36 },
  bridgeNotice: { paddingHorizontal: 16, paddingTop: 8 },
  offlineBanner: { paddingHorizontal: 16, paddingTop: 8 },
  filters: {
    flexDirection: "row",
    gap: variant["chip.gap"],
    paddingHorizontal: variant["row.inset"],
    paddingTop: 10,
    paddingBottom: 2,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 4,
  },
  actionValue: { marginLeft: "auto" },
  /** WhatsApp's pencil FAB: 56 dp, 16 dp corners, brand green. */
  waFabWrap: {
    position: "absolute",
    right: 16,
    alignItems: "flex-end",
    gap: 10,
  },
  waFabMenu: { alignItems: "flex-end", gap: 8 },
  waFabItem: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: "#1F2C34",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
  },
  waFab: {
    width: 56,
    height: 56,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: modeChrome.fabColor ?? colors.signal,
    shadowColor: "#000",
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  filter: {
    minHeight: variant["chip.height"],
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: variant["chip.height"] / 2,
    backgroundColor: modeChrome.chipColor ?? chromeTokens.chipColor,
  },
  filterLabel: { fontSize: 14, lineHeight: 18 },
  filterActive: {
    backgroundColor: modeChrome.chipActive ?? chromeTokens.chipActive,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.rule,
    marginLeft: 71,
  },
  listArea: { flex: 1, backgroundColor: chromeTokens.listColor },
  list: { flex: 1 },
  skeletonOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.paperSunk,
  },
  skeletonRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 13,
    paddingHorizontal: 20,
    paddingVertical: 13,
    minHeight: 76,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.rule,
  },
  skeletonAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.rule,
  },
  skeletonBody: { flex: 1, gap: 8 },
  skeletonBar: { height: 10, backgroundColor: colors.rule, borderRadius: 1 },
  emptyWrap: { paddingHorizontal: 0 },
  inlineError: { paddingHorizontal: 20, paddingVertical: 10 },
});
