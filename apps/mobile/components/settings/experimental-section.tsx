import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { AppText } from "@/components/ui/app-text";
import { TextButton } from "@/components/ui/button";
import { Segmented } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import {
  RowList,
  SettingsRow,
  SettingsSwitchRow,
} from "@/components/ui/settings-row";
import { FEED_DOWNLOAD_POLICIES } from "@/lib/device-prefs";
import { instagramFeatureGate } from "@/lib/experimental-instagram";
import { clearFeedCache } from "@/lib/feed-cache";
import { clearFeedMediaCache } from "@/lib/feed-media-store";
import { useI18n } from "@/lib/i18n";
import { setDevicePref, useDevicePrefs } from "@/lib/local-prefs";
import { colors, radius, space } from "@/lib/theme";
import { useAccounts } from "@/lib/use-beta";

export function ExperimentalSection() {
  const router = useRouter();
  const { t } = useI18n();
  const device = useDevicePrefs();
  const { accounts } = useAccounts();
  const enabled = device.experimentalFeed;
  const legacyEnabled = device.experimentalInstagramFeed;
  const platforms = device.experimentalFeedPlatforms;
  const gateway = instagramFeatureGate(enabled, accounts);
  const gate = instagramFeatureGate(legacyEnabled, accounts);
  const hasInstagram = platforms.includes("instagram");
  const feedReady = enabled && hasInstagram && gateway.enabled;
  const [cacheStatus, setCacheStatus] = useState<"done" | "failed" | null>(
    null,
  );

  const feedOpenCopy = !enabled
    ? t("settings.experimental.feedToggleOffCopy")
    : !hasInstagram
      ? t("settings.experimental.feedUnavailableCopy")
      : gateway.reason === "no-account"
        ? t("settings.experimental.feedNoAccountCopy")
        : gateway.reason === "personal-session-required"
          ? t("settings.experimental.personalSessionRequired")
          : gateway.account?.status === "error"
            ? t("settings.experimental.reconnectCopy")
            : gateway.account
              ? t("settings.experimental.connectedAs", {
                  name: gateway.account.display_name,
                })
              : undefined;

  const openCopy =
    gate.reason === "no-account"
      ? t("settings.experimental.noAccountCopy")
      : gate.reason === "personal-session-required"
        ? t("settings.experimental.personalSessionRequired")
        : gate.reason === "toggle-off"
          ? t("settings.experimental.toggleOffCopy")
          : gate.account?.status === "error"
            ? t("settings.experimental.reconnectCopy")
            : gate.account
              ? t("settings.experimental.connectedAs", {
                  name: gate.account.display_name,
                })
              : undefined;

  const toggleInstagramPlatform = () => {
    const next = hasInstagram
      ? platforms.filter((platform) => platform !== "instagram")
      : ["instagram" as const, ...platforms];
    void setDevicePref(
      "experimentalFeedPlatforms",
      next.length > 0 ? next : ["instagram"],
    );
  };

  const downloadOptions: Array<{
    value: (typeof FEED_DOWNLOAD_POLICIES)[number];
    label: string;
  }> = [
    { value: "off", label: t("settings.experimental.downloadOff") },
    { value: "wifi", label: t("settings.experimental.downloadWifi") },
    { value: "always", label: t("settings.experimental.downloadAlways") },
  ];

  const clearCache = async () => {
    const cacheOk = await clearFeedCache();
    const mediaOk = await clearFeedMediaCache();
    setCacheStatus(cacheOk && mediaOk ? "done" : "failed");
  };

  const showAccountNotice =
    (enabled &&
      (gateway.reason === "no-account" ||
        gateway.reason === "personal-session-required")) ||
    (legacyEnabled &&
      (gate.reason === "no-account" ||
        gate.reason === "personal-session-required"));
  const noticeReason =
    enabled &&
    (gateway.reason === "no-account" ||
      gateway.reason === "personal-session-required")
      ? gateway.reason
      : gate.reason;
  const showErrorNotice =
    (enabled && gateway.enabled && gateway.account?.status === "error") ||
    (legacyEnabled && gate.enabled && gate.account?.status === "error");

  return (
    <View style={styles.body}>
      <AppText variant="meta">{t("settings.experimental.lede")}</AppText>

      <View style={styles.group}>
        <AppText variant="label">
          {t("settings.experimental.feedSection")}
        </AppText>
        <SettingsSwitchRow
          label={t("settings.experimental.feedToggle")}
          hint={t("settings.experimental.feedToggleHint")}
          value={enabled}
          onValueChange={(next) => void setDevicePref("experimentalFeed", next)}
        />
      </View>

      <View style={styles.group}>
        <AppText variant="label">
          {t("settings.experimental.platforms")}
        </AppText>
        <View style={styles.chips} accessibilityRole="group">
          <PlatformChip
            label={t("settings.experimental.platformInstagram")}
            selected={hasInstagram}
            onPress={toggleInstagramPlatform}
          />
          <PlatformChip
            label={t("settings.experimental.platformTiktok")}
            selected={platforms.includes("tiktok")}
            disabled
          />
        </View>
        <AppText variant="micro" color={colors.moss}>
          {t("settings.experimental.platformsHint")}
        </AppText>
      </View>

      <View style={styles.group}>
        <AppText variant="label">
          {t("settings.experimental.downloadPolicy")}
        </AppText>
        <Segmented
          options={downloadOptions}
          value={device.experimentalFeedDownloadPolicy}
          onChange={(next) =>
            void setDevicePref("experimentalFeedDownloadPolicy", next)
          }
          label={t("settings.experimental.downloadPolicy")}
        />
        <AppText variant="micro" color={colors.moss}>
          {t("settings.experimental.downloadPolicyHint")}
        </AppText>
      </View>

      <View style={styles.group}>
        <RowList>
          <SettingsRow
            label={t("settings.experimental.openExperimentalFeed")}
            subtitle={feedOpenCopy}
            disabled={!feedReady}
            onPress={() => router.push("/(app)/experimental/feed")}
          />
          <SettingsRow
            label={t("settings.experimental.openTiktokChats")}
            subtitle={t("settings.experimental.tiktokChatsHint")}
            onPress={() => router.push("/(app)/experimental/tiktok-chats")}
          />
          <SettingsRow
            label={t("settings.experimental.clearFeedCache")}
            subtitle={
              cacheStatus === "done"
                ? t("settings.experimental.clearFeedCacheDone")
                : cacheStatus === "failed"
                  ? t("settings.experimental.clearFeedCacheFailed")
                  : t("settings.experimental.clearFeedCacheHint")
            }
            onPress={() => void clearCache()}
          />
        </RowList>
        <AppText variant="micro" color={colors.moss}>
          {t("settings.experimental.localNote")}
        </AppText>
      </View>

      <View style={styles.group}>
        <AppText variant="label">
          {t("settings.experimental.instagram")}
        </AppText>
        <SettingsSwitchRow
          label={t("settings.experimental.toggle")}
          hint={t("settings.experimental.toggleHint")}
          value={legacyEnabled}
          onValueChange={(next) =>
            void setDevicePref("experimentalInstagramFeed", next)
          }
        />
      </View>

      <View style={styles.group}>
        <RowList>
          <SettingsRow
            label={t("settings.experimental.openInstagramFeed")}
            subtitle={openCopy}
            disabled={!gate.enabled}
            onPress={() => router.push("/(app)/experimental/instagram")}
          />
        </RowList>
      </View>

      {showAccountNotice ? (
        <Notice
          tone="offline"
          action={
            <TextButton onPress={() => router.push("/(app)/accounts")}>
              {t("settings.experimental.accounts")}
            </TextButton>
          }
        >
          {noticeReason === "no-account"
            ? t("settings.experimental.noAccountNotice")
            : t("settings.experimental.personalSessionRequired")}
        </Notice>
      ) : null}

      {showErrorNotice ? (
        <Notice
          tone="danger"
          action={
            <TextButton onPress={() => router.push("/(app)/accounts")}>
              {t("settings.experimental.reconnect")}
            </TextButton>
          }
        >
          {t("settings.experimental.sessionExpired")}
        </Notice>
      ) : null}
    </View>
  );
}

function PlatformChip({
  label,
  selected,
  disabled = false,
  onPress,
}: {
  label: string;
  selected: boolean;
  disabled?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected, disabled }}
      accessibilityLabel={label}
      disabled={disabled || !onPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected ? styles.chipSelected : null,
        disabled ? styles.chipDisabled : null,
        pressed ? styles.chipPressed : null,
      ]}
    >
      <AppText
        variant="meta"
        color={selected ? colors.paper : colors.ink}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { gap: 18 },
  group: { gap: 10 },
  chips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  chip: {
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
    backgroundColor: colors.wash,
    justifyContent: "center",
  },
  chipSelected: {
    borderColor: colors.signal,
    backgroundColor: colors.signal,
  },
  chipDisabled: { opacity: 0.45 },
  chipPressed: { opacity: 0.75 },
});
