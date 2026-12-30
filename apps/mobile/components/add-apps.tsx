import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

import { AppText } from "./ui/app-text";
import { Notice } from "./ui/notice";
import { PressableScale } from "./ui/pressable-scale";
import { Reveal } from "./ui/reveal";
import { SourceGlyph } from "./ui/source-glyph";
import {
  accountStatusLabel,
  accountsForSource,
  sourceLabel,
} from "@/lib/beta";
import {
  launcherSources,
  sourceConnected,
  tileDelay,
  worstAccountStatus,
  worstStatus,
} from "@/lib/add-apps";
import { motion } from "@/lib/motion";
import { useI18n } from "@/lib/i18n";
import { isExperimentalSource } from "@/lib/source-brand";
import { colors, fonts } from "@/lib/theme";
import type {
  AccountStatus,
  BridgeAccount,
  Source,
  SourceInfo,
} from "@/lib/types";

function statusTone(status: AccountStatus): string {
  if (status === "connected") return colors.success;
  if (status === "error") return colors.danger;
  if (status === "connecting" || status === "reconnecting") return colors.moss;
  return colors.edge;
}

/**
 * The Add-apps launcher: Connected on top, Not connected below, one tile per
 * source with its real brand mark. Both entry points render this exact
 * component — the full-screen window on Accounts and the sheet on the inbox —
 * so the two surfaces cannot drift apart.
 */
export function AddAppsLauncher({
  accounts,
  whatsappConnected,
  smsConnected = false,
  sources,
  supported = true,
  notice,
  progress,
  reduced = false,
  onPick,
}: {
  accounts: BridgeAccount[];
  whatsappConnected: boolean;
  /** This phone is the SMS gateway; SMS has no bridge account. */
  smsConnected?: boolean;
  /** Server metadata; when omitted every source is offered. */
  sources?: SourceInfo[];
  supported?: boolean;
  /** An inline message, e.g. why a source cannot be added. */
  notice?: string | null;
  /** The window's detail driver; the sheet has no exit animation. */
  progress?: SharedValue<number>;
  reduced?: boolean;
  onPick: (source: Source) => void;
}) {
  const { t } = useI18n();
  const idle = useSharedValue(0);
  const detail = progress ?? idle;
  const { width } = useWindowDimensions();
  const tileWidth = Math.max(56, Math.floor((width - 40 - 3 * 16) / 4));

  return (
    <View style={styles.launcher}>
      {!supported ? (
        <Notice tone="warn">{t("accounts.whatsappOnly")}</Notice>
      ) : null}
      {notice ? <Notice tone="plain">{notice}</Notice> : null}
      <LauncherSection
        title={t("accounts.connectedTitle")}
        which="connected"
        accounts={accounts}
        whatsappConnected={whatsappConnected}
        smsConnected={smsConnected}
        sources={sources}
        supported={supported}
        detail={detail}
        tileWidth={tileWidth}
        reduced={reduced}
        onPick={onPick}
      />
      <LauncherSection
        title={t("accounts.notConnectedTitle")}
        which="disconnected"
        accounts={accounts}
        whatsappConnected={whatsappConnected}
        smsConnected={smsConnected}
        sources={sources}
        supported={supported}
        detail={detail}
        tileWidth={tileWidth}
        reduced={reduced}
        onPick={onPick}
      />
    </View>
  );
}

function LauncherSection({
  title,
  which,
  accounts,
  whatsappConnected,
  smsConnected,
  sources,
  supported,
  detail,
  tileWidth,
  reduced,
  onPick,
}: {
  title: string;
  which: "connected" | "disconnected";
  accounts: BridgeAccount[];
  whatsappConnected: boolean;
  smsConnected: boolean;
  sources?: SourceInfo[];
  supported: boolean;
  detail: SharedValue<number>;
  tileWidth: number;
  reduced: boolean;
  onPick: (source: Source) => void;
}) {
  const connected = which === "connected";
  const list = launcherSources(accounts, whatsappConnected, which, smsConnected);
  if (list.length === 0) return null;

  // A connected section speaks with the worst voice in it: one error is not
  // hidden by three healthy accounts.
  const statuses = list.flatMap((source): AccountStatus[] => {
    if (source === "whatsapp") {
      return whatsappConnected ? ["connected"] : [];
    }
    if (source === "sms") {
      return smsConnected ? ["connected"] : [];
    }
    return accountsForSource(accounts, source).map((account) => account.status);
  });
  const status = connected ? worstStatus(statuses) : null;

  return (
    <Reveal distance={6} style={styles.section}>
      <View style={styles.sectionHead}>
        <AppText variant="label">{title}</AppText>
        {status ? (
          <AppText variant="micro" color={statusTone(status)}>
            {accountStatusLabel(status)}
          </AppText>
        ) : null}
      </View>
      <View style={styles.grid}>
        {list.map((source, index) => {
          const worst =
            source === "whatsapp"
              ? whatsappConnected
                ? ("connected" as AccountStatus)
                : null
              : source === "sms"
                ? smsConnected
                  ? ("connected" as AccountStatus)
                  : null
                : worstAccountStatus(accountsForSource(accounts, source));
          const available =
            source === "whatsapp" ||
            source === "sms" ||
            (supported &&
              (!sources || sources.some((entry) => entry.id === source)));
          return (
            <LauncherTile
              key={source}
              source={source}
              index={index}
              connected={sourceConnected(
                source,
                accounts,
                whatsappConnected,
                smsConnected,
              )}
              available={available}
              status={worst}
              detail={detail}
              tileWidth={tileWidth}
              reduced={reduced}
              onPick={onPick}
            />
          );
        })}
      </View>
    </Reveal>
  );
}

function LauncherTile({
  source,
  index,
  connected,
  available,
  status,
  detail,
  tileWidth,
  reduced,
  onPick,
}: {
  source: Source;
  index: number;
  connected: boolean;
  available: boolean;
  status: AccountStatus | null;
  detail: SharedValue<number>;
  tileWidth: number;
  reduced: boolean;
  onPick: (source: Source) => void;
}) {
  const { t } = useI18n();
  // The tile leaves (and returns) with an 18 ms stagger driven by the shared
  // `detail` progress, so no layout animation is needed and web behaves too.
  // `detail` runs for one quick duration; the delay is expressed as a fraction
  // of it.
  const start = Math.min(tileDelay(index) / motion.duration.quick, 0.9);
  const animated = useAnimatedStyle(() => {
    if (reduced) {
      return { opacity: 1 - detail.value, transform: [{ scale: 1 }] };
    }
    const t =
      detail.value <= start
        ? 0
        : Math.min(1, (detail.value - start) / (1 - start));
    return {
      opacity: 1 - t,
      transform: [{ scale: 1 - 0.06 * t }],
    };
  });

  return (
    <Animated.View style={[animated, { width: tileWidth }]}>
      {/* The 0.4 sits on the inner copy so it multiplies with, instead of
          overriding, the animated exit opacity. */}
      <View style={available ? undefined : styles.unavailable}>
        <PressableScale
          onPress={() => onPick(source)}
          pressedScale={0.94}
          accessibilityRole="button"
          accessibilityLabel={`${sourceLabel(source)}, ${
            isExperimentalSource(source)
              ? `${t("settings.experimental.title")}, `
              : ""
          }${
            !available
              ? t("accounts.unavailable")
              : connected
                ? accountStatusLabel(status ?? "connected")
                : t("accounts.notConnectedLower")
          }`}
          containerStyle={styles.tile}
        >
          <SourceGlyph
            source={source}
            connected={connected}
            statusColor={
              connected && status ? statusTone(status) : undefined
            }
          />
          <AppText
            variant="micro"
            numberOfLines={1}
            color={connected ? colors.ink : colors.moss}
            style={styles.tileLabel}
          >
            {available ? sourceLabel(source) : t("accounts.unavailable")}
          </AppText>
          {isExperimentalSource(source) ? (
            <AppText
              variant="micro"
              numberOfLines={1}
              adjustsFontSizeToFit
              color={colors.moss}
              style={styles.tileTag}
            >
              {t("settings.experimental.title")}
            </AppText>
          ) : null}
        </PressableScale>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  launcher: { gap: 26 },
  section: { gap: 12 },
  sectionHead: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 12,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: 16,
    rowGap: 20,
  },
  tile: { alignItems: "center", gap: 6 },
  tileLabel: {
    fontFamily: fonts.uiMedium,
    textAlign: "center",
    maxWidth: "100%",
  },
  tileTag: { fontSize: 10, lineHeight: 13, marginTop: -4, maxWidth: "100%" },
  unavailable: { opacity: 0.4 },
});
