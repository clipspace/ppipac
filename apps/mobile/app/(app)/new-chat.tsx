import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { ApiError } from "@ppipac/client-core";

import { DirectSheet } from "@/components/direct-sheet";
import { ChatAvatar } from "@/components/chat-avatar";
import { AppText } from "@/components/ui/app-text";
import { Button, IconButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { PressableScale } from "@/components/ui/pressable-scale";
import { SearchField } from "@/components/ui/search-field";
import { Screen } from "@/components/ui/screen";
import { SkeletonBlock } from "@/components/ui/skeleton";
import { SourceGlyph } from "@/components/ui/source-glyph";
import { api } from "@/lib/api";
import { normalizeChat, sourceLabel } from "@/lib/beta";
import { openChatFromNewChat } from "@/lib/chat-nav";
import {
  loadDeviceContacts,
  type DeviceContact,
} from "@/lib/device-contacts";
import { colorForKey, formatPhone, initials } from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import {
  DIRECTORY_DEBOUNCE_MS,
  NEW_CHAT_QUERY_MAX_LENGTH,
  RequestSequence,
  buildDirectStartPayload,
  createDebouncer,
  directoryContactKey,
  directoryContactSubtitle,
  groupDirectoryContacts,
  isAbortedRequest,
  localUsernameForQuery,
  looksLikePhoneQuery,
  mergeDirectoryContacts,
  newChatErrorKey,
  normalizeNewChatQuery,
  resolveContactAction,
  smsNewPhoneParam,
  type NewChatErrorKey,
} from "@/lib/new-chat";
import {
  countryForRegion,
  preferredRegion,
  rememberRegion,
  smsPhoneToE164,
} from "@/lib/phone";
import { queryClient, queryKeys } from "@/lib/query";
import { sourceMonogram } from "@/lib/source-brand";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import { useAutoDownloadAllowed } from "@/lib/use-auto-download";
import { useKeyboardInset } from "@/lib/use-keyboard";
import { useOffline } from "@/lib/use-offline";
import { colors, fonts } from "@/lib/theme";
import type {
  DirectoryContact,
  DirectorySearchResult,
  Source,
} from "@/lib/types";

const AVATAR = 44;

/* --------------------------------------------------------------- avatars */

function ContactAvatar({ contact }: { contact: DirectoryContact }) {
  const autoDownload = useAutoDownloadAllowed();
  const [failed, setFailed] = useState(false);
  if (contact.chat_id) {
    return (
      <ChatAvatar
        chatId={contact.chat_id}
        title={contact.title}
        size={AVATAR}
        enabled={sourceHasProfilePhotos(contact.source)}
      />
    );
  }
  const rawUrl = contact.avatar_url?.trim();
  const url = rawUrl && /^https?:\/\//i.test(rawUrl) ? rawUrl : null;
  if (url && autoDownload && !failed) {
    return (
      <Image
        source={{ uri: url }}
        style={styles.avatarImage}
        contentFit="cover"
        transition={120}
        onError={() => setFailed(true)}
        accessibilityIgnoresInvertColors
      />
    );
  }
  const colorKey =
    contact.remote_id ?? contact.user_id ?? contact.username ?? contact.title;
  return (
    <View
      style={[
        styles.avatarFallback,
        { backgroundColor: colorForKey(colorKey) },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <AppText style={styles.avatarInitials}>{initials(contact.title)}</AppText>
    </View>
  );
}

function LetterAvatar({ name }: { name: string }) {
  return (
    <View
      style={[
        styles.avatarFallback,
        { backgroundColor: colorForKey(name) },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <AppText style={styles.avatarInitials}>{initials(name)}</AppText>
    </View>
  );
}

/* ------------------------------------------------------------------ rows */

function ActionRow({
  avatar,
  title,
  subtitle,
  action,
  busy = false,
  disabled = false,
  interactive = true,
  explanation,
  errorText,
  onPress,
  accessibilityHint,
}: {
  avatar: ReactNode;
  title: string;
  subtitle?: string | null;
  action: string;
  busy?: boolean;
  disabled?: boolean;
  interactive?: boolean;
  explanation?: string | null;
  errorText?: string | null;
  onPress?: () => void;
  accessibilityHint?: string;
}) {
  const canPress = interactive && !disabled && !busy;
  const muted = !interactive;
  return (
    <PressableScale
      disabled={!canPress}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={
        subtitle ? `${title}. ${subtitle}` : title
      }
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !canPress, busy }}
      containerStyle={styles.rowWrap}
      style={({ pressed }) => [
        styles.row,
        pressed && canPress ? styles.rowPressed : null,
        (muted || (disabled && !busy)) ? styles.rowMuted : null,
      ]}
    >
      {avatar}
      <View style={styles.rowBody}>
        <AppText variant="body" numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="meta" color={colors.moss} numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
        {explanation ? (
          <AppText variant="micro" color={colors.moss} numberOfLines={2}>
            {explanation}
          </AppText>
        ) : null}
        {errorText ? (
          <AppText
            variant="micro"
            color={colors.danger}
            accessibilityLiveRegion="polite"
          >
            {errorText}
          </AppText>
        ) : null}
      </View>
      <View style={styles.rowAction}>
        {busy ? (
          <ActivityIndicator size="small" color={colors.moss} />
        ) : (
          <AppText
            variant="label"
            color={muted ? colors.moss : colors.signal}
            numberOfLines={1}
          >
            {action}
          </AppText>
        )}
      </View>
    </PressableScale>
  );
}

function LoadingRows() {
  return (
    <View style={styles.loadingRows} accessibilityElementsHidden>
      {[0, 1, 2, 3].map((index) => (
        <View key={index} style={styles.loadingRow}>
          <SkeletonBlock
            style={styles.loadingAvatar}
            radiusValue={AVATAR / 2}
            delay={index * 80}
          />
          <View style={styles.loadingText}>
            <SkeletonBlock
              style={styles.loadingTitle}
              delay={index * 80}
            />
            <SkeletonBlock
              style={styles.loadingSubtitle}
              delay={index * 80 + 40}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

/* ---------------------------------------------------------------- screen */

export default function NewChatScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const { offline } = useOffline();
  const keyboardInset = useKeyboardInset();
  const region = useMemo(() => countryForRegion(preferredRegion()).region, []);

  const [query, setQuery] = useState("");
  const [response, setResponse] = useState<DirectorySearchResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<NewChatErrorKey | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{
    key: string;
    messageKey: NewChatErrorKey;
  } | null>(null);
  const [ppipacOpen, setPpipacOpen] = useState(false);
  const [deviceContacts, setDeviceContacts] = useState<DeviceContact[]>([]);

  const trimmedQuery = normalizeNewChatQuery(query);

  const sequenceRef = useRef<RequestSequence | null>(null);
  if (!sequenceRef.current) sequenceRef.current = new RequestSequence();
  const sequence = sequenceRef.current;
  const abortRef = useRef<AbortController | null>(null);
  const debouncerRef = useRef<ReturnType<typeof createDebouncer> | null>(null);
  if (!debouncerRef.current) {
    debouncerRef.current = createDebouncer(DIRECTORY_DEBOUNCE_MS);
  }
  const busyRef = useRef<string | null>(null);

  const runSearch = useCallback(
    async (term: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const token = sequence.next();
      setLoading(true);
      setErrorKey(null);
      try {
        const result = await api.directorySearch(term, {
          signal: controller.signal,
        });
        if (!sequence.isCurrent(token)) return;
        setResponse(result);
      } catch (cause) {
        if (!sequence.isCurrent(token) || isAbortedRequest(cause)) return;
        setResponse(null);
        setErrorKey(newChatErrorKey(cause));
      } finally {
        if (sequence.isCurrent(token)) {
          setLoading(false);
          if (abortRef.current === controller) abortRef.current = null;
        }
      }
    },
    [sequence],
  );

  // Debounced query with immediate empty-query recent-chats load.
  useEffect(() => {
    debouncerRef.current?.cancel();
    sequence.invalidate();
    abortRef.current?.abort();
    abortRef.current = null;
    setResponse(null);
    setErrorKey(null);
    setRowError(null);
    setLoading(true);
    if (trimmedQuery === "") {
      void runSearch("");
      return;
    }
    debouncerRef.current?.schedule(() => {
      void runSearch(trimmedQuery);
    });
    return () => {
      debouncerRef.current?.cancel();
    };
  }, [trimmedQuery, runSearch, sequence]);

  useEffect(
    () => () => {
      debouncerRef.current?.cancel();
      sequence.invalidate();
      abortRef.current?.abort();
    },
    [sequence],
  );

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Ask for address-book access lazily on the first query, not when the screen
  // merely opens (recent chats do not use device contacts).
  const contactsRequestedRef = useRef(false);
  useEffect(() => {
    if (trimmedQuery === "" || contactsRequestedRef.current) return;
    contactsRequestedRef.current = true;
    void loadDeviceContacts().then((list) => {
      if (mountedRef.current) setDeviceContacts(list);
    });
  }, [trimmedQuery]);

  const smsE164 = useMemo(
    () => (looksLikePhoneQuery(trimmedQuery) ? smsPhoneToE164(trimmedQuery, region) : null),
    [trimmedQuery, region],
  );
  const localUsername = useMemo(
    () => localUsernameForQuery(trimmedQuery),
    [trimmedQuery],
  );

  const mergedContacts = useMemo(() => {
    if (!response) return [];
    return mergeDirectoryContacts({
      contacts: response.contacts,
      deviceContacts,
      query: trimmedQuery,
      region,
      smsE164,
    });
  }, [response, deviceContacts, trimmedQuery, region, smsE164]);

  const sections = useMemo(
    () => groupDirectoryContacts(mergedContacts),
    [mergedContacts],
  );

  const retry = useCallback(() => {
    void runSearch(trimmedQuery);
  }, [runSearch, trimmedQuery]);

  const begin = useCallback((key: string): boolean => {
    if (busyRef.current) return false;
    busyRef.current = key;
    setBusyKey(key);
    setRowError(null);
    return true;
  }, []);

  const finish = useCallback(() => {
    busyRef.current = null;
    setBusyKey(null);
  }, []);

  const refreshAfterCreate = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.chats }),
      queryClient.invalidateQueries({ queryKey: queryKeys.contacts }),
    ]);
  }, []);

  const startDirectory = useCallback(
    async (contact: DirectoryContact, key: string) => {
      if (!begin(key)) return;
      if (offline) {
        setRowError({ key, messageKey: "newChat.errOffline" });
        finish();
        return;
      }
      const payload = buildDirectStartPayload(contact);
      if (!payload) {
        setRowError({ key, messageKey: "newChat.errUnsupportedSource" });
        finish();
        return;
      }
      try {
        const result = await api.startDirectChat(payload);
        await refreshAfterCreate();
        openChatFromNewChat(router, result.chat_id);
      } catch (cause) {
        setRowError({ key, messageKey: newChatErrorKey(cause) });
      } finally {
        finish();
      }
    },
    [begin, finish, offline, refreshAfterCreate, router],
  );

  const startSms = useCallback(
    async (e164: string, key: string) => {
      if (!begin(key)) return;
      if (offline) {
        setRowError({ key, messageKey: "newChat.errOffline" });
        finish();
        return;
      }
      try {
        const chat = await api.createSmsChat(e164);
        rememberRegion(region);
        await refreshAfterCreate();
        openChatFromNewChat(router, chat.id);
      } catch (cause) {
        setRowError({ key, messageKey: newChatErrorKey(cause) });
      } finally {
        finish();
      }
    },
    [begin, finish, offline, refreshAfterCreate, region, router],
  );

  const startLocal = useCallback(
    async (username: string, key: string) => {
      if (!begin(key)) return;
      if (offline) {
        setRowError({ key, messageKey: "newChat.errOffline" });
        finish();
        return;
      }
      try {
        const chat = normalizeChat(await api.openDirectChat(username));
        if (!chat) {
          setRowError({ key, messageKey: "newChat.errGeneric" });
          return;
        }
        await refreshAfterCreate();
        openChatFromNewChat(router, chat.id);
      } catch (cause) {
        setRowError({ key, messageKey: newChatErrorKey(cause) });
      } finally {
        finish();
      }
    },
    [begin, finish, offline, refreshAfterCreate, router],
  );

  const openLocalFromSheet = useCallback(
    async (username: string) => {
      if (offline) {
        throw new ApiError(0, "network_error", t("newChat.errOffline"));
      }
      const chat = normalizeChat(await api.openDirectChat(username));
      if (!chat) {
        throw new ApiError(500, "invalid_response", t("newChat.errGeneric"));
      }
      await refreshAfterCreate();
      openChatFromNewChat(router, chat.id);
    },
    [offline, refreshAfterCreate, router, t],
  );

  const rowErrorText = (key: string): string | null =>
    rowError?.key === key ? t(rowError.messageKey) : null;

  const smsRowKey = smsE164 ? `sms:${smsE164}` : null;
  const localRowKey = localUsername ? `ppipac:${localUsername}` : null;

  const partialHint =
    response?.partial === true ? (
      <Notice tone="warn">{t("newChat.partial")}</Notice>
    ) : null;

  const searchError =
    errorKey && !loading ? (
      <Notice
        tone={errorKey === "newChat.errOffline" ? "offline" : "danger"}
        action={
          <Button variant="outline" size="sm" onPress={retry}>
            {t("common.tryAgain")}
          </Button>
        }
      >
        {t(errorKey)}
      </Notice>
    ) : null;

  const quickActions = (
    <View style={styles.group}>
      <View style={styles.sectionHeader}>
        <AppText variant="label">{t("newChat.quickActions")}</AppText>
      </View>
      <ActionRow
        avatar={<SourceGlyph source="sms" size={AVATAR} />}
        title={t("newChat.smsQuickAction")}
        subtitle={t("newChat.smsRowSubtitle")}
        action={t("newChat.actionOpen")}
        onPress={() => {
          const phone = smsNewPhoneParam(trimmedQuery);
          router.push(
            phone
              ? { pathname: "/(app)/sms-new", params: { phone } }
              : "/(app)/sms-new",
          );
        }}
      />
      <ActionRow
        avatar={
          <View style={styles.localGlyph}>
            <AppText variant="label" color={colors.moss}>
              {sourceMonogram("local")}
            </AppText>
          </View>
        }
        title={t("newChat.ppipacQuickAction")}
        subtitle={t("newChat.ppipacRowSubtitle")}
        action={t("newChat.actionOpen")}
        onPress={() => setPpipacOpen(true)}
      />
    </View>
  );

  const hasContent =
    mergedContacts.length > 0 ||
    Boolean(smsE164) ||
    Boolean(localUsername);

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label={t("common.back")}
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="section">{t("newChat.title")}</AppText>
        <View style={styles.headerSpacer} />
      </View>
      <View style={styles.searchWrap}>
        <SearchField
          value={query}
          onChangeText={(value) => {
            setQuery(value);
            setRowError(null);
          }}
          placeholder={t("newChat.placeholder")}
          accessibilityLabel={t("newChat.placeholder")}
          clearLabel={t("chat.clearSearch")}
          autoFocus
          maxLength={NEW_CHAT_QUERY_MAX_LENGTH}
          trailing={
            loading ? (
              <ActivityIndicator
                size="small"
                color={colors.moss}
                accessibilityLabel={t("newChat.searching")}
                style={styles.searchSpinner}
              />
            ) : null
          }
        />
      </View>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: styles.content.paddingBottom + keyboardInset },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        {loading && !response ? <LoadingRows /> : null}

        {searchError}

        {partialHint}

        {response && trimmedQuery !== "" ? (
          <AppText variant="label" color={colors.moss}>
            {t("newChat.resultsFor", { query: trimmedQuery })}
          </AppText>
        ) : null}

        {smsE164 && smsRowKey ? (
          <ActionRow
            avatar={<SourceGlyph source="sms" size={AVATAR} />}
            title={t("newChat.smsRowTitle", {
              phone: formatPhone(smsE164),
            })}
            subtitle={t("newChat.smsRowSubtitle")}
            action={t("newChat.actionCreate")}
            busy={busyKey === smsRowKey}
            disabled={busyKey !== null}
            errorText={rowErrorText(smsRowKey)}
            onPress={() => {
              if (smsE164) void startSms(smsE164, smsRowKey);
            }}
          />
        ) : null}

        {sections.map((section) => (
          <View key={section.source} style={styles.group}>
            <View style={styles.sectionHeader}>
              <SourceGlyph source={section.source as Source} size={22} />
              <AppText variant="label">
                {sourceLabel(section.source as Source)}
              </AppText>
            </View>
            {section.contacts.map((contact, index) => {
              const action = resolveContactAction(contact);
              const key = `${directoryContactKey(contact)}:${index}`;
              const subtitle =
                directoryContactSubtitle(contact, formatPhone) ??
                sourceLabel(contact.source);
              const actionLabel =
                action === "open"
                  ? t("newChat.actionOpen")
                  : action === "create"
                    ? t("newChat.actionCreate")
                    : t("newChat.actionUnavailable");
              return (
                <ActionRow
                  key={key}
                  avatar={<ContactAvatar contact={contact} />}
                  title={contact.title}
                  subtitle={subtitle}
                  action={actionLabel}
                  busy={busyKey === key}
                  disabled={busyKey !== null || action === "existing_only"}
                  interactive={action !== "existing_only"}
                  explanation={
                    action === "existing_only"
                      ? t("newChat.existingOnly", {
                          source: sourceLabel(contact.source),
                        })
                      : null
                  }
                  errorText={rowErrorText(key)}
                  accessibilityHint={
                    action === "open"
                      ? t("a11y.opensConversation")
                      : action === "create"
                        ? t("newChat.actionCreate")
                        : undefined
                  }
                  onPress={() => {
                    if (action === "open" && contact.chat_id) {
                      openChatFromNewChat(router, contact.chat_id);
                    } else if (action === "create") {
                      void startDirectory(contact, key);
                    }
                  }}
                />
              );
            })}
          </View>
        ))}

        {localUsername && localRowKey ? (
          <View style={styles.group}>
            <View style={styles.sectionHeader}>
              <View style={styles.localGlyphSmall}>
                <AppText variant="micro" color={colors.moss}>
                  {sourceMonogram("local")}
                </AppText>
              </View>
              <AppText variant="label">{sourceLabel("local")}</AppText>
            </View>
            <ActionRow
              avatar={<LetterAvatar name={localUsername} />}
              title={t("newChat.ppipacRowTitle", { username: localUsername })}
              subtitle={t("newChat.ppipacRowSubtitle")}
              action={t("newChat.actionCreate")}
              busy={busyKey === localRowKey}
              disabled={busyKey !== null}
              errorText={rowErrorText(localRowKey)}
              onPress={() => void startLocal(localUsername, localRowKey)}
            />
          </View>
        ) : null}

        {response && trimmedQuery !== "" && !hasContent ? (
          <EmptyState
            title={t("newChat.noResultsTitle")}
            body={t("newChat.noResultsBody", { query: trimmedQuery })}
          />
        ) : null}

        {response && trimmedQuery === "" ? (
          <>
            {response.contacts.length > 0 ? (
              <View style={styles.group}>
                <View style={styles.sectionHeader}>
                  <AppText variant="label">{t("newChat.recent")}</AppText>
                </View>
                {mergedContacts.map((contact, index) => {
                  const action = resolveContactAction(contact);
                  const key = `${directoryContactKey(contact)}:${index}`;
                  const subtitle =
                    directoryContactSubtitle(contact, formatPhone) ??
                    sourceLabel(contact.source);
                  const actionLabel =
                    action === "open"
                      ? t("newChat.actionOpen")
                      : action === "create"
                        ? t("newChat.actionCreate")
                        : t("newChat.actionUnavailable");
                  return (
                    <ActionRow
                      key={key}
                      avatar={<ContactAvatar contact={contact} />}
                      title={contact.title}
                      subtitle={`${sourceLabel(contact.source)} · ${subtitle}`}
                      action={actionLabel}
                      busy={busyKey === key}
                      disabled={
                        busyKey !== null || action === "existing_only"
                      }
                      interactive={action !== "existing_only"}
                      explanation={
                        action === "existing_only"
                          ? t("newChat.existingOnly", {
                              source: sourceLabel(contact.source),
                            })
                          : null
                      }
                      errorText={rowErrorText(key)}
                      onPress={() => {
                        if (action === "open" && contact.chat_id) {
                          openChatFromNewChat(router, contact.chat_id);
                        } else if (action === "create") {
                          void startDirectory(contact, key);
                        }
                      }}
                    />
                  );
                })}
              </View>
            ) : (
              <EmptyState
                title={t("newChat.emptyTitle")}
                body={t("newChat.emptyBody")}
              />
            )}
            {quickActions}
          </>
        ) : null}

        {response && trimmedQuery !== "" && !hasContent ? quickActions : null}

        {!response && searchError ? quickActions : null}
      </ScrollView>

      <DirectSheet
        visible={ppipacOpen}
        onClose={() => setPpipacOpen(false)}
        onOpen={openLocalFromSheet}
        title={t("newChat.ppipacQuickAction")}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    minHeight: 54,
  },
  headerSpacer: { flex: 1 },
  searchWrap: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  searchSpinner: { marginRight: 8 },
  content: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 32,
    gap: 16,
  },
  loadingRows: { gap: 14, paddingVertical: 8 },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  loadingAvatar: { width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2 },
  loadingText: { flex: 1, gap: 6 },
  loadingTitle: { height: 14, width: "55%" },
  loadingSubtitle: { height: 11, width: "35%" },
  group: { gap: 2 },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 2,
  },
  rowWrap: { width: "100%" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.edge,
    minHeight: 64,
  },
  rowPressed: { opacity: 0.65 },
  rowMuted: { opacity: 0.5 },
  rowBody: { flex: 1, gap: 2 },
  rowAction: { alignItems: "flex-end", justifyContent: "center", minWidth: 54 },
  avatarImage: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
    backgroundColor: colors.raised,
  },
  avatarFallback: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarInitials: {
    fontFamily: fonts.uiMedium,
    fontSize: AVATAR * 0.36,
    lineHeight: AVATAR * 0.44,
    color: colors.ground,
  },
  localGlyph: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
  },
  localGlyphSmall: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
  },
});
