import { useEffect, useState, type ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { AppText } from "@/components/ui/app-text";
import { IconButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { PressableScale } from "@/components/ui/pressable-scale";
import { Reveal } from "@/components/ui/reveal";
import { SourceGlyph } from "@/components/ui/source-glyph";
import {
  accountStatusLabel,
  accountsForSource,
  sourceLabel,
} from "@/lib/beta";
import {
  addAppsHeader,
  connectedSources,
  morphGeometry,
  notConnectedSources,
  tileDelay,
  worstAccountStatus,
  type AddAppsPhase,
  type Rect,
} from "@/lib/add-apps";
import { motion } from "@/lib/motion";
import { colors, fonts, radius } from "@/lib/theme";
import { useKeyboardInset } from "@/lib/use-keyboard";
import type {
  AccountStatus,
  BridgeAccount,
  Source,
  SourceInfo,
} from "@/lib/types";

function statusTone(status: AccountStatus): string {
  if (status === "connected") return colors.success;
  if (status === "error") return colors.danger;
  if (status === "connecting") return colors.signal;
  return colors.edge;
}

/**
 * The Add-apps window: one Modal owned by the accounts screen.
 *
 * It morphs out of the measured button (or fades in for a `?source=` deep
 * link), then swaps between the launcher and a login/manage body. The surface
 * is the only thing that scales; the text lives in a separate layer that is
 * revealed once the surface is nearly full-screen, so nothing ever stretches.
 */
export function AddAppsWindow({
  phase,
  source,
  anchor,
  direct = false,
  accounts,
  sources,
  supported = true,
  notice,
  busy = false,
  onClose,
  onBack,
  onPick,
  footer,
  children,
}: {
  phase: AddAppsPhase;
  source: Source | null;
  /** The measured trigger button; null means no morph. */
  anchor: Rect | null;
  /** `?source=` opens straight into a body with a plain fade. */
  direct?: boolean;
  accounts: BridgeAccount[];
  sources: SourceInfo[];
  supported?: boolean;
  /** An inline message, e.g. why a source cannot be added. */
  notice?: string | null;
  /** Blocks back/close while a request is in flight. */
  busy?: boolean;
  onClose: () => void;
  onBack: () => void;
  onPick: (source: Source) => void;
  /** The sticky primary action of a login form. */
  footer?: ReactNode;
  children?: ReactNode;
}) {
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const keyboardInset = useKeyboardInset();
  const open = phase !== "closed";
  const inDetail = phase === "login" || phase === "manage";
  const [mounted, setMounted] = useState(open);
  /**
   * The header keeps the last source after a back press so its glyph and name
   * can crossfade out while the launcher title fades back in; dropping it with
   * `source` would pop it off in one frame.
   */
  const [headerSource, setHeaderSource] = useState<Source | null>(source);

  useEffect(() => {
    if (source) setHeaderSource(source);
  }, [source]);

  const p = useSharedValue(reduced ? 1 : 0);
  const fade = useSharedValue(reduced ? 1 : 0);
  const detail = useSharedValue(0);

  useEffect(() => {
    if (!open) return;
    setMounted(true);
    if (reduced) {
      p.value = 1;
      fade.value = 1;
      return;
    }
    p.value = withSpring(1, motion.spring.snap);
    fade.value = withTiming(1, {
      duration: motion.duration.base,
      easing: motion.easing.out,
    });
  }, [open, reduced, p, fade]);

  useEffect(() => {
    if (open || !mounted) return;
    if (reduced) {
      p.value = 0;
      fade.value = 0;
      setMounted(false);
      return;
    }
    p.value = withTiming(
      0,
      { duration: motion.duration.base, easing: motion.easing.in },
      (finished) => {
        if (finished) runOnJS(setMounted)(false);
      },
    );
    fade.value = withTiming(0, { duration: motion.duration.quick });
  }, [open, mounted, reduced, p, fade]);

  // 0 = launcher, 1 = a body. The tiles read it for their staggered exit and
  // return; the body fades and lifts in on the same driver.
  useEffect(() => {
    const target = inDetail ? 1 : 0;
    if (reduced) {
      detail.value = target;
      return;
    }
    detail.value = withTiming(target, {
      duration: target ? motion.duration.quick : motion.duration.base,
      easing: target ? motion.easing.out : motion.easing.in,
    });
  }, [detail, inDetail, reduced]);

  const fadeOnly = direct || anchor === null;
  const from = morphGeometry(
    0,
    anchor ?? { x: 0, y: height / 2, width, height: 0 },
    { width, height },
    radius.card,
  );

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: fade.value * 0.34,
  }));

  const surfaceStyle = useAnimatedStyle(() => {
    if (fadeOnly) return { opacity: fade.value };
    return {
      opacity: 1,
      transform: [
        { translateX: interpolate(p.value, [0, 1], [from.translateX, 0]) },
        { translateY: interpolate(p.value, [0, 1], [from.translateY, 0]) },
        { scaleX: interpolate(p.value, [0, 1], [from.scaleX, 1]) },
        { scaleY: interpolate(p.value, [0, 1], [from.scaleY, 1]) },
      ],
      borderRadius: interpolate(p.value, [0, 1], [from.borderRadius, 0]),
    };
  });

  // The content never scales with the surface: it appears once the window is
  // nearly full-screen, then fades and lifts the last 8 dp.
  const contentStyle = useAnimatedStyle(() => {
    const t = Math.min(1, Math.max(0, (p.value - 0.75) / 0.25));
    return {
      opacity: t,
      transform: [{ translateY: 8 * (1 - t) }],
    };
  });

  const launcherStyle = useAnimatedStyle(() => ({
    opacity: 1 - detail.value,
    transform: [{ scale: 1 - 0.06 * detail.value }],
  }));

  const detailStyle = useAnimatedStyle(() => ({
    opacity: detail.value,
    transform: [{ translateY: 8 * (1 - detail.value) }],
  }));

  if (!mounted) return null;

  const header = addAppsHeader(phase, source);
  const headerInfo = headerSource
    ? sources.find((entry) => entry.id === headerSource)
    : undefined;
  const headerLabel = headerSource
    ? (headerInfo?.label ?? sourceLabel(headerSource))
    : "";
  const headerConnected = headerSource
    ? accountsForSource(accounts, headerSource).length > 0
    : false;
  const tileWidth = Math.max(
    56,
    Math.floor((width - 40 - 3 * 16) / 4),
  );

  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      presentationStyle="overFullScreen"
      onRequestClose={() => {
        if (!busy) onBack();
      }}
    >
      <View style={styles.root}>
        <Animated.View
          style={[styles.backdrop, backdropStyle]}
          pointerEvents="none"
        />
        <Animated.View style={[styles.surface, surfaceStyle]}>
          <Animated.View style={[styles.content, contentStyle]}>
            <SafeAreaView edges={["top"]} style={styles.safe}>
              <KeyboardAvoidingView
                style={styles.safe}
                behavior={Platform.OS === "ios" ? "padding" : undefined}
              >
                <View style={styles.safe}>
                  <View style={styles.header}>
                    <IconButton
                      icon="back"
                      label="Back"
                      onPress={onBack}
                      disabled={busy}
                    />
                    <HeaderTitle
                      progress={detail}
                      source={headerSource}
                      label={headerLabel}
                      connected={headerConnected}
                      launcherActive={header.launcher}
                      detailActive={header.detail !== null}
                      reduced={reduced}
                    />
                  </View>
                  <View style={styles.body}>
                    <Animated.View
                      style={styles.safe}
                      pointerEvents={inDetail ? "none" : "auto"}
                    >
                      <ScrollView
                        style={styles.scroll}
                        contentContainerStyle={styles.launcher}
                        keyboardShouldPersistTaps="handled"
                        showsVerticalScrollIndicator={false}
                      >
                        <Animated.View style={[styles.launcherBody, launcherStyle]}>
                          {!supported ? (
                            <Notice tone="warn">
                              This server only supports WhatsApp.
                            </Notice>
                          ) : null}
                          {notice ? <Notice tone="plain">{notice}</Notice> : null}
                          <LauncherSection
                            title="Connected"
                            accounts={accounts}
                            sources={sources}
                            supported={supported}
                            detail={detail}
                            tileWidth={tileWidth}
                            reduced={reduced}
                            which="connected"
                            onPick={onPick}
                          />
                          <LauncherSection
                            title="Not connected"
                            accounts={accounts}
                            sources={sources}
                            supported={supported}
                            detail={detail}
                            tileWidth={tileWidth}
                            reduced={reduced}
                            which="disconnected"
                            onPick={onPick}
                          />
                        </Animated.View>
                      </ScrollView>
                    </Animated.View>

                    {inDetail && headerSource ? (
                      <Animated.View
                        style={[styles.detailLayer, detailStyle]}
                        pointerEvents={inDetail ? "auto" : "none"}
                      >
                        <ScrollView
                          key={headerSource}
                          style={styles.scroll}
                          contentContainerStyle={styles.detailBody}
                          keyboardShouldPersistTaps="handled"
                          showsVerticalScrollIndicator={false}
                        >
                          {children}
                        </ScrollView>
                        {footer ? (
                          <Reveal
                            delay={120}
                            distance={12}
                            duration={motion.duration.base}
                            style={[
                              styles.footer,
                              {
                                paddingBottom:
                                  Math.max(keyboardInset, insets.bottom) + 12,
                              },
                            ]}
                          >
                            {footer}
                          </Reveal>
                        ) : null}
                      </Animated.View>
                    ) : null}
                  </View>
                </View>
              </KeyboardAvoidingView>
            </SafeAreaView>
          </Animated.View>
        </Animated.View>
      </View>
    </Modal>
  );
}

/**
 * One header slot for both titles: "Add app" and the picked app's glyph + name.
 *
 * Both labels are absolutely stacked inside the slot, so neither can influence
 * the layout or push the back button around. `progress` is the same `detail`
 * driver as the body swap; it fades one label out while the other fades in (a
 * 4–6 dp lift in the direction of travel), and it ends at exactly 0/1 so the
 * outgoing label is fully invisible at rest.
 */
function HeaderTitle({
  progress,
  source,
  label,
  connected,
  launcherActive,
  detailActive,
  reduced,
}: {
  progress: SharedValue<number>;
  source: Source | null;
  label: string;
  connected: boolean;
  launcherActive: boolean;
  detailActive: boolean;
  reduced: boolean;
}) {
  const launcherStyle = useAnimatedStyle(() => ({
    opacity: 1 - progress.value,
    transform: [{ translateY: reduced ? 0 : -4 * progress.value }],
  }));
  const detailStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: reduced ? 0 : 6 * (1 - progress.value) }],
  }));
  // The header glyph is the grid glyph's small sibling; growing it the last
  // few percent keeps it from popping in at full size.
  const glyphStyle = useAnimatedStyle(() => ({
    transform: [{ scale: reduced ? 1 : 0.86 + 0.14 * progress.value }],
  }));

  return (
    <View style={styles.titleSlot}>
      <Animated.View
        style={[styles.titleLayer, launcherStyle]}
        pointerEvents="none"
        accessibilityElementsHidden={!launcherActive}
        importantForAccessibility={
          launcherActive ? "auto" : "no-hide-descendants"
        }
      >
        <AppText variant="section" numberOfLines={1}>
          Add app
        </AppText>
      </Animated.View>
      {source ? (
        <Animated.View
          style={[styles.titleLayer, detailStyle]}
          pointerEvents="none"
          accessibilityElementsHidden={!detailActive}
          importantForAccessibility={
            detailActive ? "auto" : "no-hide-descendants"
          }
        >
          <Animated.View style={glyphStyle}>
            <SourceGlyph source={source} size={28} connected={connected} />
          </Animated.View>
          <AppText
            variant="section"
            numberOfLines={1}
            style={styles.detailName}
          >
            {label}
          </AppText>
        </Animated.View>
      ) : null}
    </View>
  );
}

function LauncherSection({
  title,
  which,
  accounts,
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
  sources: SourceInfo[];
  supported: boolean;
  detail: SharedValue<number>;
  tileWidth: number;
  reduced: boolean;
  onPick: (source: Source) => void;
}) {
  const connected = which === "connected";
  const list = connected
    ? connectedSources(accounts)
    : notConnectedSources(accounts);
  if (list.length === 0) return null;

  // A connected section speaks with the worst voice in it: one error is not
  // hidden by three healthy accounts.
  const status = connected
    ? worstAccountStatus(
        list.flatMap((source) => accountsForSource(accounts, source)),
      )
    : null;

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
          const sourceAccounts = accountsForSource(accounts, source);
          const isConnected = sourceAccounts.length > 0;
          const worst = worstAccountStatus(sourceAccounts);
          const available =
            supported && sources.some((entry) => entry.id === source);
          return (
            <LauncherTile
              key={source}
              source={source}
              index={index}
              connected={isConnected}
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
            !available
              ? "unavailable"
              : connected
                ? accountStatusLabel(status ?? "connected")
                : "not connected"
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
            {available ? sourceLabel(source) : "Unavailable"}
          </AppText>
        </PressableScale>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.ink,
  },
  surface: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.paper,
    overflow: "hidden",
  },
  content: { flex: 1 },
  safe: { flex: 1 },
  /** Everything below the one shared header. */
  body: { flex: 1 },
  scroll: { flex: 1 },
  /** The body paints over the launcher while the launcher animates away. */
  detailLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    minHeight: 54,
  },
  /** The one header slot both titles share; absolute layers keep it fixed. */
  titleSlot: {
    flex: 1,
    height: 44,
    justifyContent: "center",
    paddingRight: 12,
  },
  /** A label layer: pinned to the slot, so neither title can move the other. */
  titleLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  detailName: { flex: 1 },
  launcher: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 40 },
  launcherBody: { gap: 26 },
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
  unavailable: { opacity: 0.4 },
  detailBody: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 32,
    gap: 16,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.rule,
    backgroundColor: colors.ground,
  },
});
