import { StyleSheet, View } from "react-native";

import { colors } from "@/lib/theme";

/**
 * A thin paper progress rule. The fill keeps a 1px stub once work has begun so
 * a slow first chunk still reads as "started", and it never overshoots.
 */
export function ProgressBar({
  value,
  label,
  height = 6,
  tone = colors.signal,
}: {
  /** 0..1. */
  value: number;
  label?: string;
  height?: number;
  tone?: string;
}) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const percent = Math.round(clamped * 100);
  const width = clamped > 0 ? Math.max(2, percent) : 0;

  return (
    <View
      style={[styles.track, { height, borderRadius: height / 2 }]}
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? "Progress"}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
    >
      <View
        style={[
          styles.fill,
          {
            width: `${width}%`,
            height,
            borderRadius: height / 2,
            backgroundColor: tone,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    width: "100%",
    overflow: "hidden",
    backgroundColor: colors.ruleStrong,
  },
  fill: {
    minWidth: 0,
  },
});
