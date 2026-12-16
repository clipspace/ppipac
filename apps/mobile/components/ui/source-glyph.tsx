import { StyleSheet, View } from "react-native";

import { BrandMark, type BrandName } from "@/components/brand-icons";
import { AppText } from "@/components/ui/app-text";
import { colors, fonts, radius } from "@/lib/theme";
import type { Source } from "@/lib/types";

/**
 * A source's real brand mark in a neutral well. The monogram stays as the
 * fallback for a source without a mark, so a new source still renders.
 */
const SOURCE_BRANDS: Partial<Record<Source, BrandName>> = {
  whatsapp: "whatsapp",
  telegram: "telegram",
  discord: "discord",
  slack: "slack",
  matrix: "matrix",
  instagram: "instagram",
  facebook: "facebook",
};

const MONOGRAMS: Record<Source, string> = {
  whatsapp: "W",
  telegram: "T",
  discord: "D",
  slack: "S",
  matrix: "M",
  instagram: "I",
  facebook: "F",
};

export function SourceGlyph({
  source,
  size = 56,
  connected = false,
  dimmed = false,
  statusColor,
}: {
  source: Source;
  /** Side of the square well; the header uses 28, the grid 56. */
  size?: number;
  /** Connected sources keep their mark and show the status dot. */
  connected?: boolean;
  /** An unavailable source keeps its well but reads as disabled. */
  dimmed?: boolean;
  /** The 8 dp status dot; omitted on the header glyph. */
  statusColor?: string;
}) {
  const brand = SOURCE_BRANDS[source];
  const glyph = Math.round(size * 0.39);
  const mark = Math.round(size * 0.57);
  const dot = Math.max(6, Math.round(size * 0.143));

  return (
    <View
      style={[
        styles.well,
        {
          width: size,
          height: size,
          borderRadius: size === 28 ? radius.control : radius.card,
        },
        dimmed ? styles.dimmed : null,
      ]}
    >
      {brand ? (
        <BrandMark name={brand} size={mark} />
      ) : (
        <AppText
          style={{
            fontFamily: fonts.display,
            fontSize: glyph,
            lineHeight: glyph * 1.15,
            color: colors.moss,
          }}
        >
          {MONOGRAMS[source]}
        </AppText>
      )}
      {connected && statusColor ? (
        <View
          style={[
            styles.dot,
            {
              width: dot,
              height: dot,
              borderRadius: dot / 2,
              backgroundColor: statusColor,
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  well: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
  },
  dot: {
    position: "absolute",
    right: -3,
    bottom: -3,
    borderWidth: 2,
    borderColor: colors.paper,
  },
  dimmed: { opacity: 0.4 },
});
