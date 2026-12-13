//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Appearance mode picker.
 *
 * Self-contained: `AppearancePicker` is a settings row that opens its own
 * sheet; `AppearancePickerSheet` is the same sheet for a caller that owns the
 * state. Only names are used — no other app's logo, wordmark or icon appears.
 *
 * The mini conversation is drawn with the mode's own tokens, so a light
 * WhatsApp-style wall and a black Instagram-style wall are visible side by
 * side before the app reloads.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import {
  APPEARANCES,
  applyAppearanceMode,
  appearanceById,
  bubbleTokensFor,
  readAppearanceMode,
  type AppearanceMode,
  type AppearanceModeDefinition,
  type BubbleTokens,
} from "@/lib/appearance";
import { paletteById, readPaletteId } from "@/lib/palettes";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Sheet } from "./ui/sheet";

/** Read once at bundle load, like `theme.ts`; never per row render. */
const activePalette = paletteById(readPaletteId());

/** The preview always shows the mode's own look, not the current palette. */
function previewTokens(mode: AppearanceModeDefinition): BubbleTokens {
  const palette = mode.inkFromPalette
    ? activePalette
    : paletteById(mode.paletteId);
  return bubbleTokensFor(mode.id, palette);
}

/** A two-bubble mini conversation, drawn with the mode's tokens. */
function ModePreview({ mode }: { mode: AppearanceModeDefinition }) {
  const tokens = previewTokens(mode);
  const radius = Math.min(tokens.bubbleRadius, 16);

  return (
    <View
      style={[styles.preview, { backgroundColor: tokens.wallColor }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.previewChip, { backgroundColor: tokens.chipColor }]}>
        <AppText style={[styles.previewChipText, { color: tokens.chipText }]}>
          12:40
        </AppText>
      </View>
      <AppText style={[styles.previewSender, { color: tokens.senderNameColor }]}>
        Nina
      </AppText>
      <View
        style={[
          styles.previewBubble,
          styles.previewIn,
          {
            backgroundColor: tokens.incomingColor,
            borderRadius: radius,
            borderBottomLeftRadius:
              tokens.tailRadius > 0 ? tokens.tailRadius : radius,
          },
        ]}
      >
        <AppText style={[styles.previewText, { color: tokens.incomingText }]}>
          Ahoj
        </AppText>
      </View>
      <View
        style={[
          styles.previewBubble,
          styles.previewOut,
          {
            backgroundColor: tokens.outgoingColor,
            borderRadius: radius,
            borderBottomRightRadius:
              tokens.tailRadius > 0 ? tokens.tailRadius : radius,
          },
        ]}
      >
        <AppText style={[styles.previewText, { color: tokens.outgoingText }]}>
          On the train
        </AppText>
      </View>
    </View>
  );
}

/** The sheet: one radio row per mode, with the honest note and a preview. */
export function AppearancePickerSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const [current, setCurrent] = useState<AppearanceMode>(() =>
    readAppearanceMode(),
  );

  return (
    <Sheet visible={visible} onClose={onClose}>
      <AppText variant="section">Appearance mode</AppText>
      <AppText variant="micro" color={colors.moss}>
        Each mode approximates another chat app's wall, bubbles and shapes —
        close, not a copy. The app restarts once to repaint every screen.
      </AppText>
      <View
        style={styles.list}
        accessibilityRole="radiogroup"
        accessibilityLabel="Appearance mode"
      >
        {APPEARANCES.map((mode) => {
          const active = mode.id === current;
          return (
            <Pressable
              key={mode.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
              accessibilityLabel={`${mode.name}. ${mode.note}`}
              onPress={() => {
                setCurrent(mode.id);
                onClose();
                applyAppearanceMode(mode.id);
              }}
              style={({ pressed }) => [
                styles.option,
                active ? { borderColor: colors.signal } : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <ModePreview mode={mode} />
              <View style={styles.copy}>
                <View style={styles.nameRow}>
                  <AppText variant="body">{mode.name}</AppText>
                  {active ? (
                    <AppText variant="micro" color={colors.signal}>
                      Now
                    </AppText>
                  ) : null}
                </View>
                <AppText variant="micro" color={colors.moss}>
                  {mode.note}
                </AppText>
              </View>
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}

/**
 * The settings row, mirroring the colour-palette row: swatches, the current
 * mode, the note and a plain "Change" label (no nested pressable, so a screen
 * reader announces one target).
 */
export function AppearancePicker() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<AppearanceMode>(() =>
    readAppearanceMode(),
  );
  const mode = appearanceById(current);
  const tokens = previewTokens(mode);

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Appearance mode: ${mode.name}. ${mode.note} Change`}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.row,
          pressed ? styles.pressed : null,
        ]}
      >
        <View style={styles.swatches} accessibilityElementsHidden>
          {[tokens.wallColor, tokens.incomingColor, tokens.outgoingColor].map(
            (swatch) => (
              <View
                key={swatch}
                style={[styles.swatch, { backgroundColor: swatch }]}
              />
            ),
          )}
        </View>
        <View style={styles.copy}>
          <AppText variant="body">{mode.name}</AppText>
          <AppText variant="micro" color={colors.moss}>
            {mode.note}
          </AppText>
        </View>
        <AppText variant="micro" color={colors.moss}>
          Change
        </AppText>
      </Pressable>
      <AppearancePickerSheet
        visible={open}
        onClose={() => {
          setCurrent(readAppearanceMode());
          setOpen(false);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 44,
  },
  swatches: { flexDirection: "row", gap: 3 },
  swatch: { width: 12, height: 28, borderRadius: 2 },
  copy: { flex: 1, gap: 2 },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  list: { gap: 8, paddingTop: 6 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: colors.rule,
  },
  pressed: { opacity: 0.7 },
  preview: {
    width: 104,
    paddingVertical: 5,
    paddingHorizontal: 5,
    gap: 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
  },
  previewChip: {
    alignSelf: "center",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    marginBottom: 1,
  },
  previewChipText: {
    fontFamily: fonts.ui,
    fontSize: 7,
    lineHeight: 9,
  },
  previewSender: {
    fontFamily: fonts.uiSemibold,
    fontSize: 7,
    lineHeight: 9,
    marginLeft: 2,
  },
  previewBubble: {
    maxWidth: "92%",
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  previewIn: { alignSelf: "flex-start" },
  previewOut: { alignSelf: "flex-end" },
  previewText: {
    fontFamily: fonts.ui,
    fontSize: 8,
    lineHeight: 10,
  },
});
