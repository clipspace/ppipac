import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import type { ScheduledMessage } from "@ppipac/contracts";

import { ScheduleSheet } from "@/components/schedule-sheet";
import { AppText } from "@/components/ui/app-text";
import { IconButton, TextButton } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { Reveal } from "@/components/ui/reveal";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { api, describeError } from "@/lib/api";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { formatDueTime, relativeDueTime } from "@/lib/scheduling";
import { queryClient, queryKeys, useCachedData } from "@/lib/query";
import { colors } from "@/lib/theme";

const STATUS_COPY: Record<ScheduledMessage["status"], TranslationKey> = {
  pending: "scheduled.status.pending",
  sending: "scheduled.status.sending",
  blocked_locked: "scheduled.status.blocked_locked",
  sent: "scheduled.status.sent",
  failed: "scheduled.status.failed",
  canceled: "scheduled.status.canceled",
};

const ACTIVE_STATUSES: ScheduledMessage["status"][] = [
  "pending",
  "sending",
  "blocked_locked",
  "failed",
];

export default function ScheduledScreen() {
  const router = useRouter();
  const dialog = useDialog();
  const { t } = useI18n();
  const cached = useCachedData<ScheduledMessage[]>(queryKeys.scheduled);
  const [loading, setLoading] = useState(cached === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rescheduleId, setRescheduleId] = useState<string | null>(null);

  const load = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const items = await api.scheduled();
      queryClient.setQueryData(queryKeys.scheduled, items);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const items = cached ?? [];
  const active = useMemo(
    () => items.filter((item) => ACTIVE_STATUSES.includes(item.status)),
    [items],
  );
  const past = useMemo(
    () => items.filter((item) => !ACTIVE_STATUSES.includes(item.status)),
    [items],
  );

  async function mutate(
    id: string,
    action: () => Promise<ScheduledMessage>,
  ) {
    setBusyId(id);
    setError(null);
    try {
      const next = await action();
      queryClient.setQueryData<ScheduledMessage[]>(queryKeys.scheduled, (current) =>
        (current ?? []).map((item) => (item.id === next.id ? next : item)),
      );
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusyId(null);
    }
  }

  function renderItem(item: ScheduledMessage, index: number) {
    const manageable = item.status === "pending" || item.status === "blocked_locked";
    return (
      <Reveal
        key={item.id}
        delay={Math.min(index, 5) * 35}
        distance={6}
        style={styles.item}
      >
        <AppText variant="body" numberOfLines={2}>
          {item.text ?? t("common.attachment")}
        </AppText>
        <AppText variant="meta">
          {formatDueTime(item.send_at)} · {relativeDueTime(item.send_at)} ·{" "}
          {t(STATUS_COPY[item.status])}
        </AppText>
        {item.last_error ? (
          <AppText variant="micro" color={colors.danger}>
            {item.last_error}
          </AppText>
        ) : null}
        <View style={styles.itemActions}>
          {manageable ? (
            <>
              <TextButton onPress={() => setRescheduleId(item.id)}>
                {t("scheduled.reschedule")}
              </TextButton>
              <TextButton
                onPress={() =>
                  dialog.show({
                    title: t("scheduled.cancelTitle"),
                    message: t("scheduled.cancelBody"),
                    actions: [
                      { label: t("common.keep"), cancel: true },
                      {
                        label: t("scheduled.cancelMessage"),
                        destructive: true,
                        onPress: () =>
                          void mutate(item.id, () => api.cancelScheduled(item.id)),
                      },
                    ],
                  })
                }
                color={colors.danger}
              >
                {t("common.cancel")}
              </TextButton>
            </>
          ) : null}
          {item.status === "failed" ? (
            <TextButton
              onPress={() => void mutate(item.id, () => api.retryScheduled(item.id))}
            >
              {t("scheduled.retryNow")}
            </TextButton>
          ) : null}
          <TextButton
            onPress={() =>
              router.push({
                pathname: "/(app)/chat/[id]",
                params: { id: item.chat_id },
              })
            }
          >
            {t("scheduled.openChat")}
          </TextButton>
        </View>
        {busyId === item.id ? (
          <AppText variant="micro" color={colors.moss}>
            {t("common.updating")}
          </AppText>
        ) : null}
      </Reveal>
    );
  }

  const rescheduleItem = items.find((item) => item.id === rescheduleId) ?? null;

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label={t("common.back")}
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="section" style={styles.headerTitle}>
          {t("scheduled.title")}
        </AppText>
        <TextButton onPress={() => void load(true)} disabled={refreshing}>
          {t("common.refresh")}
        </TextButton>
      </View>
      <Rule />

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load(true)}
            tintColor={colors.moss}
            colors={[colors.moss]}
            progressBackgroundColor={colors.paper}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        <AppText variant="meta">{t("scheduled.intro")}</AppText>

        {error ? <Notice tone="danger">{error}</Notice> : null}

        {loading && items.length === 0 ? (
          <AppText variant="meta">{t("scheduled.loading")}</AppText>
        ) : active.length === 0 && past.length === 0 ? (
          <EmptyState
            title={t("scheduled.emptyTitle")}
            body={t("scheduled.emptyBody")}
          />
        ) : (
          <>
            {active.length > 0 ? (
              <View style={styles.group}>
                <AppText variant="label">{t("scheduled.waiting")}</AppText>
                {active.map(renderItem)}
              </View>
            ) : null}
            {past.length > 0 ? (
              <View style={styles.group}>
                <AppText variant="label">{t("scheduled.history")}</AppText>
                {past.map(renderItem)}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      <ScheduleSheet
        visible={Boolean(rescheduleId)}
        onClose={() => setRescheduleId(null)}
        title={t("scheduled.rescheduleTitle")}
        subtitle={
          rescheduleItem
            ? `${rescheduleItem.text ?? t("common.attachment")} · ${t(STATUS_COPY[rescheduleItem.status])}`
            : undefined
        }
        onPick={(at) => {
          const item = rescheduleItem;
          if (!item) return;
          void mutate(item.id, () =>
            api.rescheduleScheduled(item.id, at.toISOString()),
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    minHeight: 54,
  },
  headerTitle: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 40, gap: 16 },
  group: { gap: 4 },
  item: {
    gap: 4,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.rule,
  },
  itemActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 14,
    paddingTop: 2,
  },
});
