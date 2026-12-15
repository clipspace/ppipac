//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * The custom palette editor: pick a base, then move four colours.
 *
 * Deliberately four knobs, not a colour wheel. ppipac's palette is a ground,
 * a surface, an ink and one signal colour; the other twenty-odd tokens are
 * derived in `palette-custom.ts` so a user cannot pick a pair the design would
 * reject (the derivation pushes body ink to 4.5:1 on whatever ground they
 * chose). Ground, surface and ink walk a tone ladder; the accent rotates hue.
 *
 * Storage is the existing `ppipac-palette.txt`, extended with one `custom|…`
 * line (see `palettes.ts`). Saving goes through `applyCustomPalette`, the same
 * write + reload path a stock palette uses, so every screen reacts.
 */

import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import {
  adjustCustomColor,
  customChoiceFrom,
  CUSTOM_ROLES,
  deriveCustomPalette,
  type CustomPaletteChoice,
  type CustomRole,
} from "@/lib/palette-custom";
import {
  applyCustomPalette,
  paletteById,
  readCustomPalette,
  readPaletteId,
  USER_PALETTES,
  type Palette,
} from "@/lib/palettes";
import { colors, fonts, radius } from "@/lib/theme";

const ROLE_LABELS: Record<CustomRole, string> = {
  ground: "Ground",
  surface: "Surface",
  ink: "Ink",
  accent: "Accent",
};

const ROLE_HINTS: Record<CustomRole, string> = {
  ground: "The chat wall and every screen behind it.",
  surface: "Cards, inbox rows and the composer.",
  ink: "Body text; pushed to stay readable on the ground.",
  accent: "One signal colour: send, badges, links.",
};

/**
 * What the editor starts from: the saved custom palette if there is one, else
 * the palette currently selected. Starting from graphite every time would make
 * "custom" feel like a reset.
 */
function seedChoice(): CustomPaletteChoice {
  const stored = readCustomPalette();
  if (stored) return stored;
  const current = readPaletteId();
  return customChoiceFrom(paletteById(current === "custom" ? "graphite" : current));
}

function BaseChip({
  palette,
  active,
  onPress,
}: {
  palette: Palette;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`Start from ${palette.name}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.baseChip,
        active ? styles.baseChipActive : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <View
        style={[styles.baseSwatch, { backgroundColor: palette.colors.ground }]}
        accessibilityElementsHidden
      >
        <View style={{ flex: 1, backgroundColor: palette.colors.surface }} />
        <View style={{ height: 6, backgroundColor: palette.colors.accent }} />
      </View>
      <AppText variant="micro">{palette.name}</AppText>
    </Pressable>
  );
}

function StepButton({
  label,
  accessibilityLabel,
  onPress,
}: {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [styles.step, pressed ? styles.pressed : null]}
    >
      <AppText style={styles.stepGlyph}>{label}</AppText>
    </Pressable>
  );
}

export function PaletteEditor({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<CustomPaletteChoice>(seedChoice);

  // A saved palette or a mode switch may have changed the seed while closed.
  useEffect(() => {
    if (visible) setChoice(seedChoice());
  }, [visible]);

  const derived = deriveCustomPalette(choice);

  function setRole(role: CustomRole, value: string) {
    setChoice((previous) => ({
      ...previous,
      colors: { ...previous.colors, [role]: value },
    }));
  }

  function save() {
    onClose();
    applyCustomPalette(choice);
  }

  return (
    <Sheet visible={visible} onClose={onClose}>
      <AppText variant="section">Custom palette</AppText>
      <AppText variant="micro" color={colors.moss}>
        Start from one of the five, then move any of the four colours. Everything
        else — bubbles, links, timestamps, badges — is derived so the text stays
        readable. The app restarts once to repaint every screen.
      </AppText>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.baseRow}
        accessibilityLabel="Base palette"
      >
        {USER_PALETTES.map((palette) => (
          <BaseChip
            key={palette.id}
            palette={palette}
            active={palette.id === choice.base}
            onPress={() => setChoice(customChoiceFrom(palette))}
          />
        ))}
      </ScrollView>

      <View style={[styles.preview, { backgroundColor: derived.colors.ground }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <View style={[styles.previewCard, { backgroundColor: derived.colors.surface }]}>
          <AppText style={[styles.previewInk, { color: derived.colors.text }]}>Aa</AppText>
          <View style={[styles.previewAccent, { backgroundColor: derived.colors.accent }]} />
        </View>
        <View style={styles.previewBubbles}>
          <View
            style={[
              styles.previewBubble,
              { backgroundColor: derived.colors.raised },
            ]}
          />
          <View
            style={[
              styles.previewBubble,
              styles.previewBubbleOut,
              { backgroundColor: derived.colors.bubbleOut },
            ]}
          />
        </View>
      </View>

      <View style={styles.roles}>
        {CUSTOM_ROLES.map((role) => {
          const value = choice.colors[role];
          const step = role === "accent" ? "hue" : "tone";
          return (
            <View key={role} style={styles.roleRow}>
              <View style={[styles.roleSwatch, { backgroundColor: value }]} />
              <View style={styles.roleCopy}>
                <AppText variant="body">{ROLE_LABELS[role]}</AppText>
                <AppText variant="micro" color={colors.moss} numberOfLines={1}>
                  {ROLE_HINTS[role]}
                </AppText>
              </View>
              <AppText variant="micro" color={colors.moss}>
                {value.toUpperCase()}
              </AppText>
              <StepButton
                label="−"
                accessibilityLabel={`${ROLE_LABELS[role]}: ${step} down`}
                onPress={() =>
                  setRole(role, adjustCustomColor(role, value, -1))
                }
              />
              <StepButton
                label="+"
                accessibilityLabel={`${ROLE_LABELS[role]}: ${step} up`}
                onPress={() => setRole(role, adjustCustomColor(role, value, 1))}
              />
            </View>
          );
        })}
      </View>

      <Button variant="signal" onPress={save}>
        Save palette
      </Button>
      <TextButton onPress={onClose} color={colors.moss}>
        Cancel
      </TextButton>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  baseRow: { flexDirection: "row", gap: 8 },
  baseChip: {
    alignItems: "center",
    gap: 4,
    padding: 6,
    borderWidth: 1,
    borderColor: colors.rule,
    borderRadius: radius.card,
  },
  baseChipActive: { borderColor: colors.text },
  baseSwatch: {
    width: 30,
    height: 30,
    borderRadius: radius.compact,
    overflow: "hidden",
  },
  preview: {
    height: 92,
    borderRadius: radius.card,
    padding: 10,
    justifyContent: "space-between",
  },
  previewCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radius.compact,
  },
  previewInk: { fontFamily: fonts.uiSemibold, fontSize: 16 },
  previewAccent: { width: 26, height: 8, borderRadius: 4 },
  previewBubbles: { flexDirection: "row", gap: 6 },
  previewBubble: { width: 74, height: 16, borderRadius: 8 },
  previewBubbleOut: { marginLeft: "auto" },
  roles: { gap: 10 },
  roleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  roleSwatch: {
    width: 30,
    height: 30,
    borderRadius: radius.compact,
    borderWidth: 1,
    borderColor: colors.ruleStrong,
  },
  roleCopy: { flex: 1, minWidth: 0 },
  step: {
    width: 34,
    height: 34,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.ruleStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  stepGlyph: {
    fontFamily: fonts.uiMedium,
    fontSize: 18,
    lineHeight: 22,
    color: colors.ink,
  },
  pressed: { opacity: 0.7 },
});
