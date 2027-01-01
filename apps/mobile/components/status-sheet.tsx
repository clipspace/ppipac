import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { useAuth } from "@/lib/auth";
import { formatPhone } from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { useRealtime } from "@/lib/realtime";
import { useCachedAccounts } from "@/lib/use-beta";
import { colors } from "@/lib/theme";
import type { SyncPhase } from "@/lib/types";
import { pairingDeviceLabel, pairingPhoneLabel } from "@/lib/pairing";
import { whatsappUiState } from "@/lib/whatsapp-status";
import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";
import { Rule } from "./ui/rule";
import { Notice } from "./ui/notice";
import { TextButton } from "./ui/button";
import { Sheet } from "./ui/sheet";

function Shape({ filled, attention }: { filled: "full" | "half" | "none"; attention?: boolean }) {
  return (
    <View
      style={[
        styles.shape,
        { borderColor: attention ? colors.signal : colors.ink },
        filled === "full" ? { backgroundColor: attention ? colors.signal : colors.ink } : null,
      ]}
    >
      {filled === "half" ? (
        <View style={[styles.halfFill, { backgroundColor: colors.ink }]} />
      ) : null}
    </View>
  );
}

function syncLabel(
  phase: SyncPhase,
  t: (key: TranslationKey) => string,
): string {
  switch (phase) {
    case "live":
      return t("status.syncLive");
    case "syncing":
      return t("status.syncSyncing");
    case "offline":
      return t("status.syncOffline");
    default:
      return t("status.syncIdle");
  }
}

function accountStatusLabel(
  status: "disconnected" | "connecting" | "reconnecting" | "connected" | "error",
  t: (key: TranslationKey) => string,
): string {
  switch (status) {
    case "connected":
      return t("status.accountConnected");
    case "connecting":
      return t("status.accountConnecting");
    case "reconnecting":
      return t("status.stateReconnecting");
    case "error":
      return t("status.accountError");
    default:
      return t("status.accountDisconnected");
  }
}

export function StatusStrip({ compact = false }: { compact?: boolean }) {
  const auth = useAuth();
  const realtime = useRealtime();
  const router = useRouter();
  const { accounts } = useCachedAccounts();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [locking, setLocking] = useState(false);

  const vault =
    auth.storageMode === "plain"
      ? t("status.vaultPlain")
      : auth.status === "unlocked"
        ? t("status.vaultOpen")
        : t("status.vaultLocked");
  const whatsappUi = whatsappUiState(realtime.whatsapp);
  const whatsappDevice =
    realtime.pairingDeviceLabel ?? pairingDeviceLabel(realtime.whatsapp);
  const whatsapp =
    whatsappUi === "connected"
      ? t("status.stateConnected")
      : whatsappUi === "reconnecting"
        ? t("status.stateReconnecting")
        : whatsappUi === "pairing"
          ? t("status.statePairing")
          : whatsappUi === "error"
            ? t("status.stateError")
            : t("status.stateOffline");
  const sync = syncLabel(realtime.phase, t);
  const connectedAccounts = accounts.filter(
    (account) => account.status === "connected",
  ).length;
  const bridgeLabel =
    accounts.length > 0
      ? t("status.accountsCount", {
          connected: connectedAccounts,
          total: accounts.length,
        })
      : t("status.whatsappState", { state: whatsapp.toLowerCase() });
  const bridgeFilled =
    accounts.length > 0
      ? connectedAccounts === accounts.length
        ? "full"
        : connectedAccounts > 0
          ? "half"
          : "none"
      : whatsappUi === "connected"
        ? "full"
        : whatsappUi === "reconnecting" || whatsappUi === "pairing"
          ? "half"
          : "none";
  const bridgeAttention =
    accounts.length > 0
      ? accounts.some((account) => account.status === "error")
      : whatsappUi === "pairing" || whatsappUi === "error";

  const close = () => setOpen(false);

  async function lockNow() {
    setLocking(true);
    try {
      await auth.lock();
      close();
      router.replace("/(auth)/unlock");
    } finally {
      setLocking(false);
    }
  }

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("status.a11yStrip", {
          vault,
          bridge: bridgeLabel,
          sync,
        })}
        accessibilityHint={t("status.a11yHint")}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.strip, pressed ? { opacity: 0.65 } : null]}
      >
        <View style={styles.segment}>
          <Shape filled={auth.status === "unlocked" ? "full" : "none"} />
          <AppText variant="micro" style={styles.segmentText} numberOfLines={1}>
            {t("status.vaultSegment", { vault: vault.toLowerCase() })}
          </AppText>
        </View>
        <View style={styles.segment}>
          <Shape filled={bridgeFilled} attention={bridgeAttention} />
          <AppText variant="micro" style={styles.segmentText} numberOfLines={1}>
            {bridgeLabel}
          </AppText>
        </View>
        <View style={styles.segment}>
          <Shape
            filled={realtime.phase === "live" ? "full" : realtime.phase === "syncing" ? "half" : "none"}
            attention={realtime.phase === "offline"}
          />
          <AppText variant="micro" style={styles.segmentText} numberOfLines={1}>
            {compact
              ? sync
              : t("status.syncSegment", { sync: sync.toLowerCase() })}
          </AppText>
        </View>
        <Icon name="chevronRight" size={13} color={colors.moss} />
      </Pressable>

      <Sheet visible={open} onClose={close} maxHeightRatio={0.8}>
        <View style={styles.sheetContent}>
          <View style={styles.sheetHeader}>
            <View>
              <AppText variant="section">{t("status.title")}</AppText>
              <AppText variant="micro" style={{ marginTop: 2 }}>
                {auth.serverUrl ??
                  t("settings.device.noServerConfigured")}
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("status.closeA11y")}
              onPress={close}
              hitSlop={10}
              style={styles.close}
            >
              <Icon name="close" size={20} />
            </Pressable>
          </View>

          <Rule />

          <View style={styles.circuit}>
            <View style={styles.circuitTop}>
              <Shape filled={auth.status === "unlocked" ? "full" : "none"} />
              <AppText variant="body">{t("status.vault")}</AppText>
              <AppText variant="meta" color={colors.moss}>
                {auth.storageMode === "plain"
                  ? t("settings.value.plainStorage")
                  : vault}
              </AppText>
            </View>
            <AppText variant="meta">
              {auth.storageMode === "plain"
                ? t("status.plainBody")
                : auth.status === "unlocked"
                  ? t("status.unlockedBody")
                  : t("status.lockedBody")}
            </AppText>
            {auth.storageMode === "encrypted" ? (
              auth.status === "unlocked" ? (
                <TextButton onPress={lockNow} disabled={locking}>
                  {locking ? t("status.locking") : t("nav.lockNow")}
                </TextButton>
              ) : (
                <TextButton
                  onPress={() => {
                    close();
                    router.replace("/(auth)/unlock");
                  }}
                >
                  {t("auth.unlock")}
                </TextButton>
              )
            ) : null}
          </View>

          <Rule />

          {accounts.length > 0 ? (
            <>
              <View style={styles.circuit}>
                <View style={styles.circuitTop}>
                  <Shape
                    filled={
                      connectedAccounts === accounts.length
                        ? "full"
                        : connectedAccounts > 0 ||
                            accounts.some(
                              (account) =>
                                account.status === "connecting" ||
                                account.status === "reconnecting",
                            )
                          ? "half"
                          : "none"
                    }
                    attention={bridgeAttention}
                  />
                  <AppText variant="body">{t("nav.sources")}</AppText>
                  <AppText variant="meta" color={colors.moss}>
                    {t("status.sourcesConnected", {
                      connected: connectedAccounts,
                      total: accounts.length,
                    })}
                  </AppText>
                </View>
                {accounts.map((account) => (
                  <AppText key={account.id} variant="micro">
                    {account.display_name} ·{" "}
                    {accountStatusLabel(account.status, t)}
                    {account.last_error ? ` · ${account.last_error}` : ""}
                  </AppText>
                ))}
                <TextButton
                  onPress={() => {
                    close();
                    router.push("/(app)/accounts");
                  }}
                >
                  {t("status.manageAccounts")}
                </TextButton>
              </View>
              <Rule />
            </>
          ) : null}

          <View style={styles.circuit}>
            <View style={styles.circuitTop}>
              <Shape
                filled={
                  whatsappUi === "connected"
                    ? "full"
                    : whatsappUi === "reconnecting" || whatsappUi === "pairing"
                      ? "half"
                      : "none"
                }
                attention={whatsappUi === "error"}
              />
              <AppText variant="body">{t("accounts.whatsapp")}</AppText>
              <AppText variant="meta" color={colors.moss}>
                {whatsapp}
                {realtime.whatsapp?.phone_number
                  ? ` · ${pairingPhoneLabel(realtime.whatsapp.phone_number) ?? realtime.whatsapp.phone_number}`
                  : ""}
                {whatsappUi === "connected" && whatsappDevice
                  ? ` · ${whatsappDevice}`
                  : ""}
              </AppText>
            </View>
            <AppText variant="meta">
              {whatsappUi === "connected"
                ? t("status.whatsappConnectedBody")
                : whatsappUi === "reconnecting"
                  ? t("status.whatsappReconnectingBody")
                  : whatsappUi === "error"
                    ? (realtime.whatsapp?.last_error ??
                      t("status.whatsappErrorBody"))
                    : t("status.whatsappOfflineBody")}
            </AppText>
            <TextButton
              onPress={() => {
                close();
                router.push("/(app)/connect");
              }}
            >
              {whatsappUi === "connected" || whatsappUi === "reconnecting"
                ? t("accounts.manageWhatsApp")
                : t("status.connectWhatsApp")}
            </TextButton>
          </View>

          <Rule />

          <View style={styles.circuit}>
            <View style={styles.circuitTop}>
              <Shape
                filled={realtime.phase === "live" ? "full" : realtime.phase === "syncing" ? "half" : "none"}
                attention={realtime.phase === "offline"}
              />
              <AppText variant="body">{t("settings.chats.sync")}</AppText>
              <AppText variant="meta" color={colors.moss}>
                {sync}
              </AppText>
            </View>
            <AppText variant="meta">
              {realtime.phase === "live"
                ? t("status.syncLiveBody")
                : realtime.phase === "syncing"
                  ? t("status.syncSyncingBody")
                  : t("status.syncOfflineBody")}
            </AppText>
            <TextButton onPress={() => void realtime.syncNow()}>
              {t("status.syncNow")}
            </TextButton>
          </View>

          {realtime.lastError ? (
            <Notice tone="warn">{realtime.lastError}</Notice>
          ) : null}

          <Rule />

          <View style={styles.footer}>
            <TextButton
              onPress={() => {
                close();
                router.push("/(app)/settings");
              }}
            >
              {t("nav.settings")}
            </TextButton>
            <AppText variant="micro">
              {auth.user
                ? t("status.signedInAs", { username: auth.user.username })
                : ""}
            </AppText>
          </View>
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 20,
  },
  segment: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    flexShrink: 1,
  },
  segmentText: { flexShrink: 1 },
  shape: {
    width: 6,
    height: 6,
    borderWidth: 1,
    borderRadius: 0.5,
    overflow: "hidden",
  },
  halfFill: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
  },
  sheetContent: {
    gap: 18,
    paddingBottom: 8,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    paddingTop: 4,
  },
  close: {
    width: 44,
    height: 44,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  circuit: { gap: 7 },
  circuitTop: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
});
