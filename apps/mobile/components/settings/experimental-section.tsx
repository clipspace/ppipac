import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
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
import {
  FEED_DOWNLOAD_POLICIES,
  normalizeExperimentalFeedPlatforms,
} from "@/lib/device-prefs";
import { instagramFeatureGate } from "@/lib/experimental-instagram";
import { clearFeedCache } from "@/lib/feed-cache";
import { resetGalleryPermission } from "@/lib/auto-save";
import { useI18n } from "@/lib/i18n";
import { setDevicePref, useDevicePrefs } from "@/lib/local-prefs";
import { createStyles, useThemeVersion, colors, fonts, radius, space } from "@/lib/theme";
import {
  TIKTOK_FEED_MAX_URLS,
  addTikTokUrl,
  removeTikTokUrl,
  type TikTokUrlAddStatus,
} from "@/lib/tiktok-feed";
import { useAccounts } from "@/lib/use-beta";

export function ExperimentalSection() {
  useThemeVersion();
  const router = useRouter();
  const { t } = useI18n();
  const device = useDevicePrefs();
  const { accounts } = useAccounts();
  const enabled = device.experimentalFeed;
  const legacyEnabled = device.experimentalInstagramFeed;
  const platforms = device.experimentalFeedPlatforms;
  const tiktokUrls = device.experimentalTikTokUrls;
  const gateway = instagramFeatureGate(enabled, accounts);
  const gate = instagramFeatureGate(legacyEnabled, accounts);
  const hasInstagram = platforms.includes("instagram");
  const hasTiktok = platforms.includes("tiktok");
  const feedReady =
    enabled && ((hasInstagram && gateway.enabled) || hasTiktok);
  const [cacheStatus, setCacheStatus] = useState<"done" | "failed" | null>(
    null,
  );
  const [urlDraft, setUrlDraft] = useState("");
  const [urlFeedback, setUrlFeedback] = useState<TikTokUrlAddStatus | null>(
    null,
  );

  const feedOpenCopy = !enabled
    ? t("settings.experimental.feedToggleOffCopy")
    : hasInstagram &&
        !hasTiktok &&
        gateway.reason === "no-account"
      ? t("settings.experimental.feedNoAccountCopy")
      : hasInstagram &&
          !hasTiktok &&
          gateway.reason === "personal-session-required"
        ? t("settings.experimental.personalSessionRequired")
        : hasInstagram &&
            !hasTiktok &&
            gateway.account?.status === "error"
          ? t("settings.experimental.reconnectCopy")
          : hasInstagram && gateway.account
            ? t("settings.experimental.connectedAs", {
                name: gateway.account.display_name,
              })
            : hasTiktok
              ? tiktokUrls.length === 0
                ? t("settings.experimental.tiktokUrlsEmpty")
                : t("settings.experimental.tiktokFeedReadyCopy", {
                    count: tiktokUrls.length,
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

  const togglePlatform = (platform: "instagram" | "tiktok") => {
    const next = platforms.includes(platform)
      ? platforms.filter((entry) => entry !== platform)
      : [...platforms, platform];
    if (next.length === 0) return;
    void setDevicePref(
      "experimentalFeedPlatforms",
      normalizeExperimentalFeedPlatforms(next),
    );
  };

  const addUrl = () => {
    const result = addTikTokUrl(tiktokUrls, urlDraft);
    if (result.status === "added") {
      setUrlDraft("");
      setUrlFeedback(null);
      void setDevicePref("experimentalTikTokUrls", result.urls);
      return;
    }
    setUrlFeedback(result.status);
  };

  const removeUrl = (url: string) => {
    setUrlFeedback(null);
    void setDevicePref(
      "experimentalTikTokUrls",
      removeTikTokUrl(tiktokUrls, url),
    );
  };

  const clearUrls = () => {
    setUrlFeedback(null);
    void setDevicePref("experimentalTikTokUrls", []);
  };

  const urlFeedbackText =
    urlFeedback === "invalid"
      ? t("settings.experimental.tiktokUrlInvalid")
      : urlFeedback === "duplicate"
        ? t("settings.experimental.tiktokUrlDuplicate")
        : urlFeedback === "limit"
          ? t("settings.experimental.tiktokUrlLimit", {
              max: TIKTOK_FEED_MAX_URLS,
            })
          : null;

  const downloadOptions: Array<{
    value: (typeof FEED_DOWNLOAD_POLICIES)[number];
    label: string;
  }> = [
    { value: "off", label: t("settings.experimental.downloadOff") },
    { value: "wifi", label: t("settings.experimental.downloadWifi") },
    { value: "always", label: t("settings.experimental.downloadAlways") },
  ];

  const clearCache = async () => {
    // `clearFeedCache` already runs the registered media-cache clear hook.
    const ok = await clearFeedCache();
    setCacheStatus(ok ? "done" : "failed");
  };

  const wantsInstagramAccount = enabled && hasInstagram;
  const showAccountNotice =
    (wantsInstagramAccount &&
      (gateway.reason === "no-account" ||
        gateway.reason === "personal-session-required")) ||
    (legacyEnabled &&
      (gate.reason === "no-account" ||
        gate.reason === "personal-session-required"));
  const noticeReason =
    wantsInstagramAccount &&
    (gateway.reason === "no-account" ||
      gateway.reason === "personal-session-required")
      ? gateway.reason
      : gate.reason;
  const showErrorNotice =
    (wantsInstagramAccount &&
      gateway.enabled &&
      gateway.account?.status === "error") ||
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
          onValueChange={(next) => {
            resetGalleryPermission();
            void setDevicePref("experimentalFeed", next);
          }}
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
            onPress={() => togglePlatform("instagram")}
          />
          <PlatformChip
            label={t("settings.experimental.platformTiktok")}
            selected={hasTiktok}
            onPress={() => togglePlatform("tiktok")}
          />
        </View>
        <AppText variant="micro" color={colors.moss}>
          {t("settings.experimental.platformsHint")}
        </AppText>

        {hasTiktok ? (
          <View style={styles.urlsGroup}>
            <View style={styles.urlsHeader}>
              <AppText variant="label">
                {t("settings.experimental.tiktokUrls")}
              </AppText>
              <AppText variant="micro" color={colors.moss}>
                {`${tiktokUrls.length}/${TIKTOK_FEED_MAX_URLS}`}
              </AppText>
            </View>
            <AppText variant="micro" color={colors.moss}>
              {t("settings.experimental.tiktokUrlsHint")}
            </AppText>
            <View style={styles.urlEntryRow}>
              <TextInput
                value={urlDraft}
                onChangeText={(text) => {
                  setUrlDraft(text);
                  if (urlFeedback) setUrlFeedback(null);
                }}
                onSubmitEditing={addUrl}
                placeholder={t("settings.experimental.tiktokUrlPlaceholder")}
                placeholderTextColor={colors.moss}
                selectionColor={colors.signal}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                returnKeyType="done"
                accessibilityLabel={t("settings.experimental.tiktokUrls")}
                style={[
                  styles.urlInput,
                  urlFeedback ? styles.urlInputError : null,
                ]}
              />
              <TextButton onPress={addUrl}>
                {t("settings.experimental.tiktokUrlAdd")}
              </TextButton>
            </View>
            {urlFeedbackText ? (
              <AppText
                variant="micro"
                color={colors.danger}
                accessibilityLiveRegion="polite"
              >
                {urlFeedbackText}
              </AppText>
            ) : null}
            {tiktokUrls.length === 0 ? (
              <AppText variant="micro" color={colors.moss}>
                {t("settings.experimental.tiktokUrlsEmpty")}
              </AppText>
            ) : (
              <View style={styles.urlList}>
                {tiktokUrls.map((url) => (
                  <View key={url} style={styles.urlRow}>
                    <AppText
                      variant="micro"
                      color={colors.ink}
                      numberOfLines={1}
                      style={styles.urlText}
                    >
                      {url}
                    </AppText>
                    <TextButton
                      onPress={() => removeUrl(url)}
                      color={colors.muted}
                      accessibilityLabel={`${t("settings.experimental.tiktokUrlRemove")} ${url}`}
                    >
                      {t("settings.experimental.tiktokUrlRemove")}
                    </TextButton>
                  </View>
                ))}
                <TextButton
                  onPress={clearUrls}
                  color={colors.muted}
                >
                  {t("settings.experimental.tiktokUrlClear")}
                </TextButton>
              </View>
            )}
          </View>
        ) : null}
      </View>

      <View style={styles.group}>
        <AppText variant="label">
          {t("settings.experimental.downloadPolicy")}
        </AppText>
        <Segmented
          options={downloadOptions}
          value={device.experimentalFeedDownloadPolicy}
          onChange={(next) => {
            resetGalleryPermission();
            void setDevicePref("experimentalFeedDownloadPolicy", next);
          }}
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
  useThemeVersion();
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

const styles = createStyles(() => ({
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
  urlsGroup: { gap: 8, paddingTop: 4 },
  urlsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  urlEntryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  urlInput: {
    flex: 1,
    minHeight: 40,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.edge,
    paddingVertical: 8,
    fontFamily: fonts.ui,
    color: colors.ink,
  },
  urlInputError: { borderBottomColor: colors.danger },
  urlList: { gap: 4 },
  urlRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: 32,
  },
  urlText: { flex: 1 },
}));
