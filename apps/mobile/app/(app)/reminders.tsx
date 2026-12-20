import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import type { Reminder } from "@ppipac/contracts";

import { AppText } from "@/components/ui/app-text";
import { IconButton, TextButton } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { api, describeError } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { formatDueTime, relativeDueTime } from "@/lib/scheduling";
import { queryClient, queryKeys, useCachedData } from "@/lib/query";
import { colors } from "@/lib/theme";

export default function RemindersScreen() {
  const router = useRouter();
  const dialog = useDialog();
  const { t } = useI18n();
  const cached = useCachedData<Reminder[]>(queryKeys.reminders);
  const [loading, setLoading] = useState(cached === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const items = await api.reminders(true);
      queryClient.setQueryData(queryKeys.reminders, items);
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
  const open = useMemo(() => items.filter((item) => !item.done_at), [items]);
  const done = useMemo(() => items.filter((item) => item.done_at), [items]);

  async function replace(id: string, action: () => Promise<Reminder | null>) {
    setBusyId(id);
    setError(null);
    try {
      const next = await action();
      queryClient.setQueryData<Reminder[]>(queryKeys.reminders, (current) => {
        const list = current ?? [];
        return next
          ? list.map((item) => (item.id === next.id ? next : item))
          : list.filter((item) => item.id !== id);
      });
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusyId(null);
    }
  }

  function renderItem(reminder: Reminder) {
    return (
      <View key={reminder.id} style={styles.item}>
        <AppText variant="body" numberOfLines={2}>
          {reminder.note ?? t("reminders.defaultNote")}
        </AppText>
        <AppText variant="meta">
          {reminder.done_at
            ? t("reminders.doneAt", { time: formatDueTime(reminder.done_at) })
            : `${formatDueTime(reminder.due_at)} · ${relativeDueTime(reminder.due_at)}${reminder.fired_at ? t("reminders.missed") : ""}`}
        </AppText>
        <View style={styles.itemActions}>
          {!reminder.done_at ? (
            <TextButton
              onPress={() =>
                void replace(reminder.id, () =>
                  api.updateReminder(reminder.id, { done: true }),
                )
              }
            >
              {t("common.done")}
            </TextButton>
          ) : (
            <TextButton
              onPress={() =>
                void replace(reminder.id, () =>
                  api.updateReminder(reminder.id, { done: false }),
                )
              }
            >
              {t("reminders.reopen")}
            </TextButton>
          )}
          <TextButton
            onPress={() =>
              router.push({
                pathname: "/(app)/chat/[id]",
                params: { id: reminder.chat_id },
              })
            }
          >
            {t("reminders.openChat")}
          </TextButton>
          <TextButton
            color={colors.danger}
            onPress={() =>
              dialog.show({
                title: t("reminders.deleteTitle"),
                message: t("reminders.deleteBody"),
                actions: [
                  { label: t("common.keep"), cancel: true },
                  {
                    label: t("common.delete"),
                    destructive: true,
                    onPress: () =>
                      void replace(reminder.id, async () => {
                        await api.deleteReminder(reminder.id);
                        return null;
                      }),
                  },
                ],
              })
            }
          >
            {t("common.delete")}
          </TextButton>
        </View>
        {busyId === reminder.id ? (
          <AppText variant="micro" color={colors.moss}>
            {t("common.updating")}
          </AppText>
        ) : null}
      </View>
    );
  }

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
          {t("reminders.title")}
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
        <AppText variant="meta">{t("reminders.intro")}</AppText>

        {error ? <Notice tone="danger">{error}</Notice> : null}

        {loading && items.length === 0 ? (
          <AppText variant="meta">{t("reminders.loading")}</AppText>
        ) : items.length === 0 ? (
          <EmptyState
            title={t("reminders.emptyTitle")}
            body={t("reminders.emptyBody")}
          />
        ) : (
          <>
            {open.length > 0 ? (
              <View style={styles.group}>
                <AppText variant="label">{t("reminders.upcoming")}</AppText>
                {open.map(renderItem)}
              </View>
            ) : null}
            {done.length > 0 ? (
              <View style={styles.group}>
                <AppText variant="label">{t("common.done")}</AppText>
                {done.map(renderItem)}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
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
