//Co-created by ai DeepSeek V4.1 Flash 1017
import { Modal, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/ui/app-text";
import { PpipacMark } from "@/components/ui/ppipac-mark";
import { ProgressRing } from "@/components/ui/progress-ring";
import { loadingMarkColor } from "@/lib/boot-mark";
import { ringInnerRadius } from "@/lib/progress-ring";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { colors, fonts } from "@/lib/theme";

export type UpdateScreenPhase =
  | "prompt"
  | "downloading"
  | "paused"
  | "done"
  | "error"
  | "permission"
  | "ready";

const TITLES: Record<UpdateScreenPhase, TranslationKey> = {
  prompt: "updates.titlePrompt",
  downloading: "updates.titleDownloading",
  paused: "updates.titlePaused",
  done: "updates.titleDone",
  error: "updates.titleError",
  permission: "updates.titlePermission",
  ready: "updates.titleReady",
};

/**
 * The ring's stroke. Fixed here and handed to `ProgressRing` so the centre copy
 * can be bounded by the arc's real inner radius instead of overrunning it.
 */
const RING_STROKE = 10;

/**
 * The ring's wavelength in points. Morphe's patcher screen draws its ring with
 * a fixed `RingWavelength` of 40.dp (morphe-manager,
 * PatchingProgressIndicator.kt), not a fraction of the ring's size: the crests
 * stay tight on a big ring instead of stretching out with it.
 */
const RING_WAVELENGTH = 40;

/**
 * The updater as a room of its own: app mark, one line of what is happening,
 * a big ring with the percentage inside it, and one quiet way out.
 *
 * It replaces the small sheet because an install is not a side note: it takes
 * over the screen, it shows real megabytes while the APK arrives, and Android's
 * installer is the only thing that can finish the job. Nothing here guesses —
 * the ring only fills from bytes that actually landed, and a failed download
 * says so instead of sitting at 90% forever.
 */
export function UpdateScreen({
  phase,
  version,
  subtitle,
  big,
  small,
  message,
  notes,
  progress,
  indeterminate = false,
  closeLabel,
  primary,
  secondary,
  link,
  onClose,
  onDismiss,
}: {
  phase: UpdateScreenPhase;
  version: string;
  /** Defaults to `ppipac · v<version>`; the JS path has no new version number. */
  subtitle?: string;
  /** The loud line inside the ring, e.g. `32%` or `v0.4.25`. Omit when unknown. */
  big?: string;
  /** The quiet line under it, e.g. `15.4 / 48.0 MB`. */
  small: string;
  /** One short paragraph below the ring (why it stopped, what to do). */
  message?: string | null;
  /** Release notes from the manifest, already trimmed. */
  notes?: string | null;
  /** 0..1; only the ring uses it. */
  progress: number;
  /** Spin the ring instead of filling it, when no byte count exists. */
  indeterminate?: boolean;
  closeLabel?: string;
  primary?: { label: string; onPress: () => void } | null;
  /** A second in-app action, e.g. Retry or Cancel next to the primary one. */
  secondary?: { label: string; onPress: () => void } | null;
  /** The last-resort browser link, kept quiet under the real actions. */
  link?: { label: string; onPress: () => void } | null;
  /** Given only when the update may be left for later. */
  onClose?: (() => void) | null;
  /** Android's back gesture; same rules as `onClose`. */
  onDismiss?: () => void;
}) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const size = Math.max(180, Math.min(width - 104, 300));
  const markColor = loadingMarkColor(colors.ground, colors.text, colors.accent);
  /**
   * The ring's clear inner radius, straight from the geometry: the centreline
   * less the stroke and the wave. Copy wider than this family of circles sits
   * under the gold — and the copy is painted *after* the ring, so it would cover
   * the wave's troughs instead of the other way round.
   */
  const inner = Math.max(48, ringInnerRadius(size, RING_STROKE) - 6);
  /**
   * A percentage is four glyphs and can be big; `v0.4.25` is seven and would
   * overrun the ring at the same size, so the prompt gets a smaller face.
   */
  const bigSize = size * (phase === "prompt" ? 0.16 : 0.23);
  /** The big line's height, reserved so a dropped number moves nothing. */
  const bigLine = bigSize * 1.09;

  if (phase === "downloading") {
    // A download is a wait: the mark and its ring say enough. Keep only the
    // way out for anything not forced; the ring's label/value carry the state
    // for screen readers.
    return (
      <Modal
        visible
        animationType="fade"
        statusBarTranslucent
        onRequestClose={onDismiss ?? (() => {})}
      >
        <View
          style={[
            styles.quietScreen,
            { paddingTop: insets.top + 18, paddingBottom: insets.bottom + 18 },
          ]}
          accessibilityViewIsModal
        >
          <View style={styles.body}>
            <View
              style={{ width: size, height: size }}
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={t(TITLES[phase])}
              accessibilityState={{ busy: true }}
              accessibilityValue={
                indeterminate
                  ? undefined
                  : { min: 0, max: 100, now: Math.round(progress * 100) }
              }
            >
              <ProgressRing
                size={size}
                stroke={RING_STROKE}
                wavelength={RING_WAVELENGTH}
                fraction={progress}
                indeterminate={indeterminate}
              />
              <View
                style={[StyleSheet.absoluteFill, styles.ringCenter]}
                pointerEvents="none"
              >
                <PpipacMark
                  width={Math.round(size * 0.36)}
                  color={markColor}
                />
              </View>
            </View>
          </View>
          <View style={styles.footer}>
            {onClose ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={closeLabel ?? t("updates.close")}
                onPress={onClose}
                style={({ pressed }) => [
                  styles.close,
                  pressed ? { opacity: 0.7 } : null,
                ]}
              >
                <AppText variant="button">
                  {closeLabel ?? t("updates.close")}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <Modal
      visible
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onDismiss ?? (() => {})}
    >
      <View
        style={[
          styles.screen,
          { paddingTop: insets.top + 18, paddingBottom: insets.bottom + 18 },
        ]}
        accessibilityViewIsModal
      >
        <View style={styles.header}>
          <View style={styles.mark}>
            <PpipacMark width={30} color={markColor} />
          </View>
          <View style={styles.headerCopy}>
            <AppText variant="section" numberOfLines={1}>
              {t(TITLES[phase])}
            </AppText>
            <AppText variant="meta" numberOfLines={1}>
              {subtitle ?? `ppipac · v${version}`}
            </AppText>
          </View>
        </View>

        <View style={styles.body}>
          <View
            style={{ width: size, height: size }}
            accessibilityRole="progressbar"
            accessibilityLabel={t(TITLES[phase])}
            accessibilityValue={
              indeterminate
                ? undefined
                : { min: 0, max: 100, now: Math.round(progress * 100) }
            }
          >
            <ProgressRing
              size={size}
              stroke={RING_STROKE}
              wavelength={RING_WAVELENGTH}
              fraction={progress}
              indeterminate={indeterminate}
            />
            <View
              style={[StyleSheet.absoluteFill, styles.ringCenter]}
              pointerEvents="none"
            >
              {indeterminate ? null : big ? (
                <AppText
                  style={[
                    styles.big,
                    {
                      fontSize: bigSize,
                      lineHeight: bigLine,
                      maxWidth: inner * 2,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {big}
                </AppText>
              ) : (
                // Hold the line open: without a number the caption must not
                // slide up into the middle of the ring.
                <View style={{ height: bigLine }} />
              )}
              <AppText
                variant={indeterminate ? "body" : "meta"}
                numberOfLines={1}
                style={[styles.small, { maxWidth: inner * 2 }]}
              >
                {small}
              </AppText>
            </View>
          </View>

          {message ? (
            <AppText
              variant="meta"
              color={phase === "error" ? colors.danger : colors.muted}
              style={styles.message}
              accessibilityLiveRegion="polite"
            >
              {message}
            </AppText>
          ) : null}

          {notes ? (
            <AppText variant="micro" style={styles.notes} numberOfLines={4}>
              {notes}
            </AppText>
          ) : null}
        </View>

        <View style={styles.footer}>
          {primary ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={primary.label}
              onPress={primary.onPress}
              style={({ pressed }) => [
                styles.primary,
                pressed ? { opacity: 0.85 } : null,
              ]}
            >
              <AppText variant="button" color={colors.accentInk}>
                {primary.label}
              </AppText>
            </Pressable>
          ) : null}
          {secondary ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={secondary.label}
              onPress={secondary.onPress}
              style={({ pressed }) => [
                styles.close,
                pressed ? { opacity: 0.7 } : null,
              ]}
            >
              <AppText variant="button">{secondary.label}</AppText>
            </Pressable>
          ) : null}
          {onClose ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={closeLabel ?? t("updates.close")}
              onPress={onClose}
              style={({ pressed }) => [
                styles.close,
                pressed ? { opacity: 0.7 } : null,
              ]}
            >
              <AppText variant="button">
                {closeLabel ?? t("updates.close")}
              </AppText>
            </Pressable>
          ) : (
            <AppText variant="micro" style={styles.required}>
              {t("updates.requiredInstall")}
            </AppText>
          )}
          {link ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={link.label}
              onPress={link.onPress}
              style={({ pressed }) => [
                styles.link,
                pressed ? { opacity: 0.7 } : null,
              ]}
            >
              <AppText variant="micro" color={colors.accent}>
                {link.label}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.ground,
    paddingHorizontal: 24,
  },
  quietScreen: {
    flex: 1,
    backgroundColor: colors.ground,
    paddingHorizontal: 24,
  },
  header: { flexDirection: "row", alignItems: "center", gap: 14 },
  mark: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.rule,
    alignItems: "center",
    justifyContent: "center",
  },
  headerCopy: { flex: 1, gap: 2 },
  body: { flex: 1, alignItems: "center", justifyContent: "center", gap: 28 },
  ringCenter: { alignItems: "center", justifyContent: "center", gap: 6 },
  big: {
    fontFamily: fonts.displayBold,
    color: colors.text,
    letterSpacing: -1,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  /** Digits keep their width, so the line does not twitch as bytes climb. */
  small: { textAlign: "center", fontVariant: ["tabular-nums"] },
  message: { textAlign: "center", maxWidth: 320 },
  notes: { textAlign: "center", maxWidth: 320, color: colors.muted },
  footer: { gap: 10 },
  primary: {
    minHeight: 54,
    borderRadius: 27,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 22,
  },
  close: {
    minHeight: 54,
    borderRadius: 27,
    borderWidth: 1,
    borderColor: colors.ruleStrong,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 22,
  },
  link: { minHeight: 32, alignItems: "center", justifyContent: "center" },
  required: { textAlign: "center", paddingVertical: 12 },
});
