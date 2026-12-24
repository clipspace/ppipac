/**
 * SMS gateway setup: this Android phone sends and receives texts for the
 * account. Shows permissions, the SIM Android uses, history import and the
 * server registration status.
 */

import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useDialog } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { describeError } from "@/lib/api";
import { formatRelativeTime } from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import {
  disableSms,
  enableSms,
  importSmsHistory,
  missingSmsPermissions,
  SMS_PERMISSION_KEYS,
  smsSetupStatus,
  syncSmsOnOpen,
  type SmsPermissionKey,
  type SmsSetupStatus,
} from "@/lib/sms";
import { requestSmsPermissions } from "@/lib/sms-native";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";

const PERMISSION_LABEL: Record<SmsPermissionKey, TranslationKey> = {
  send: "sms.permissionSend",
  receive: "sms.permissionReceive",
  read: "sms.permissionRead",
};

export default function SmsSetupScreen() {
  useThemeVersion();
  const router = useRouter();
  const { t } = useI18n();
  const dialog = useDialog();
  const [status, setStatus] = useState<SmsSetupStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<
    "permissions" | "enable" | "disable" | "import" | "sync" | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importHistory, setImportHistory] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await smsSetupStatus();
      setStatus(next);
      setError(null);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!status?.enabled) return;
    void syncSmsOnOpen();
  }, [status?.enabled]);

  const missing = missingSmsPermissions(status?.permissions);
  const permissionsGranted = missing.length === 0;
  const enabled = status?.enabled ?? false;

  async function grantPermissions() {
    setBusy("permissions");
    setError(null);
    try {
      await requestSmsPermissions();
      await refresh();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(null);
    }
  }

  async function enable() {
    setBusy("enable");
    setError(null);
    setNotice(null);
    try {
      const result = await enableSms({ importHistory });
      if (!result.ok) {
        if (result.reason === "unavailable") {
          setError(t("sms.unavailableBody"));
        } else if (result.reason === "permissions" && result.missing) {
          setError(
            t("sms.permissionsMissing", {
              permissions: result.missing
                .map((key) => t(PERMISSION_LABEL[key]))
                .join(", "),
            }),
          );
        } else {
          setError(
            result.error ? describeError(result.error) : t("err.requestFailed"),
          );
        }
      } else {
        if (result.imported) {
          setNotice(
            t("sms.imported", {
              imported: result.imported.imported,
              uploaded: result.imported.uploaded,
            }),
          );
        } else {
          setNotice(t("sms.enabled"));
        }
      }
    } finally {
      await refresh();
      setBusy(null);
    }
  }

  async function importNow() {
    setBusy("import");
    setError(null);
    setNotice(null);
    try {
      const result = await importSmsHistory();
      if (!result) {
        setError(t("sms.needsSetup"));
        return;
      }
      setNotice(
        result.remaining > 0
          ? t("sms.importRemaining", { remaining: result.remaining })
          : t("sms.imported", {
              imported: result.imported,
              uploaded: result.uploaded,
            }),
      );
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(null);
    }
  }

  async function syncNow() {
    setBusy("sync");
    setError(null);
    setNotice(null);
    try {
      await syncSmsOnOpen({ force: true });
      setNotice(t("sms.synced"));
      await refresh();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(null);
    }
  }

  async function unlink() {
    setBusy("disable");
    setError(null);
    setNotice(null);
    try {
      const result = await disableSms();
      if (!result.revoked) {
        setError(
          result.error
            ? describeError(result.error)
            : t("err.requestFailed"),
        );
      } else {
        setNotice(t("sms.disabled"));
      }
    } finally {
      await refresh();
      setBusy(null);
    }
  }

  function confirmUnlink() {
    dialog.show({
      title: t("sms.unlinkTitle"),
      message: t("sms.unlinkBody"),
      actions: [
        { label: t("common.cancel"), cancel: true },
        {
          label: t("sms.unlink"),
          destructive: true,
          onPress: () => void unlink(),
        },
      ],
    });
  }

  const defaultSim =
    status?.sims.find((sim) => sim.isDefault) ?? status?.sims[0] ?? null;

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
        <AppText variant="section">{t("sms.title")}</AppText>
        <View style={styles.headerSpacer} />
        {enabled ? (
          <TextButton onPress={() => router.push("/(app)/sms-new")} color={colors.moss}>
            {t("sms.newMessage")}
          </TextButton>
        ) : null}
      </View>
      <Rule />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <AppText variant="body">{t("sms.intro")}</AppText>

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {notice ? <Notice tone="plain">{notice}</Notice> : null}

        {loading ? (
          <AppText variant="meta">{t("sms.loading")}</AppText>
        ) : !status?.nativeAvailable ? (
          <Notice tone="warn">
            <AppText variant="body" color={colors.ink}>
              {t("sms.unavailableTitle")}
            </AppText>
            <AppText variant="meta">{t("sms.unavailableBody")}</AppText>
          </Notice>
        ) : (
          <>
            <View style={styles.panel}>
              <AppText variant="label">{t("sms.permissions")}</AppText>
              {SMS_PERMISSION_KEYS.map((key) => {
                const granted = status.permissions[key];
                return (
                  <View key={key} style={styles.row}>
                    <AppText variant="body">{t(PERMISSION_LABEL[key])}</AppText>
                    <AppText
                      variant="micro"
                      color={granted ? colors.ink : colors.danger}
                    >
                      {granted
                        ? t("sms.permissionGranted")
                        : t("sms.permissionDenied")}
                    </AppText>
                  </View>
                );
              })}
              {!permissionsGranted ? (
                <Button
                  variant="outline"
                  onPress={() => void grantPermissions()}
                  loading={busy === "permissions"}
                >
                  {t("sms.grant")}
                </Button>
              ) : null}
            </View>

            <Rule />

            <View style={styles.panel}>
              <AppText variant="label">{t("sms.sim")}</AppText>
              {defaultSim ? (
                <AppText variant="body">
                  {t("sms.simDefault", {
                    name:
                      defaultSim.displayName ??
                      `SIM ${defaultSim.slotIndex + 1}`,
                  })}
                </AppText>
              ) : (
                <AppText variant="body">{t("sms.simDefaultUnknown")}</AppText>
              )}
              {status.sims.length > 1 ? (
                <AppText variant="meta">{t("sms.simSystemNote")}</AppText>
              ) : null}
            </View>

            <Rule />

            {enabled ? (
              <View style={styles.panel}>
                <AppText variant="section">{t("sms.enabled")}</AppText>
                <AppText variant="body">{t("sms.enabledBody")}</AppText>
                {status.server?.last_seen_at ? (
                  <AppText variant="meta">
                    {t("sms.lastSeen", {
                      time: formatRelativeTime(status.server.last_seen_at),
                    })}
                  </AppText>
                ) : null}
                {status.server?.enabled === false ? (
                  <Notice tone="warn">{t("sms.serverMissing")}</Notice>
                ) : null}
                <Button
                  variant="signal"
                  onPress={() => router.push("/(app)/sms-new")}
                >
                  {t("sms.newMessage")}
                </Button>
                <Button
                  variant="outline"
                  onPress={() => void syncNow()}
                  loading={busy === "sync"}
                >
                  {busy === "sync" ? t("sms.syncing") : t("sms.syncNow")}
                </Button>
                <Button
                  variant="outline"
                  onPress={() => void importNow()}
                  loading={busy === "import"}
                >
                  {t("sms.importButton")}
                </Button>
                <Button
                  variant="danger"
                  onPress={confirmUnlink}
                  loading={busy === "disable"}
                >
                  {t("sms.unlink")}
                </Button>
              </View>
            ) : (
              <View style={styles.panel}>
                <Checkbox
                  checked={importHistory}
                  onChange={setImportHistory}
                  label={t("sms.importHistory")}
                >
                  <AppText variant="body">{t("sms.importHistory")}</AppText>
                  <AppText variant="meta">{t("sms.importHistoryHint")}</AppText>
                </Checkbox>
                <Button
                  variant="signal"
                  onPress={() => void enable()}
                  loading={busy === "enable"}
                  disabled={!permissionsGranted}
                >
                  {busy === "enable" ? t("sms.enabling") : t("sms.enable")}
                </Button>
              </View>
            )}

            {status.serverError ? (
              <Notice tone="offline">{status.serverError}</Notice>
            ) : status.server?.enabled && !enabled ? (
              <Notice tone="warn">{t("sms.serverStillRegistered")}</Notice>
            ) : null}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = createStyles(() => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    minHeight: 54,
  },
  headerSpacer: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 32, gap: 20 },
  panel: { gap: 14 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
  },
}));
