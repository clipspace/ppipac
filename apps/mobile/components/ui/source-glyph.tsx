import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { colors, fonts, radius } from "@/lib/theme";
import type { Source } from "@/lib/types";

/**
 * No brand SVGs ship with the app, so a source is a monogram in a well for
 * now. The map is the seam: a real mark can replace a letter by returning an
 * element from `SOURCE_MARKS` without touching the launcher or the header.
 */
const MONOGRAMS: Record<Source, string> = {
  whatsapp: "W",
  telegram: "T",
  discord: "D",
  slack: "S",
  matrix: "M",
  instagram: "I",
  facebook: "F",
};

const SOURCE_MARKS: Partial<Record<Source, () => ReactNode>> = {};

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
  /** Connected sources fill the well with the signal colour. */
  connected?: boolean;
  /** An unavailable source keeps its well but reads as disabled. */
  dimmed?: boolean;
  /** The 8 dp status dot; omitted on the header glyph. */
  statusColor?: string;
}) {
  const mark = SOURCE_MARKS[source];
  const glyph = Math.round(size * 0.39);
  const dot = Math.max(6, Math.round(size * 0.143));

  return (
    <View
      style={[
        styles.well,
        {
          width: size,
          height: size,
          borderRadius: size === 28 ? radius.control : radius.card,
          backgroundColor: connected ? colors.signal : colors.raised,
          borderColor: connected ? colors.signal : colors.edge,
        },
        dimmed ? styles.dimmed : null,
      ]}
    >
      {mark ? (
        mark()
      ) : (
        <AppText
          style={{
            fontFamily: fonts.display,
            fontSize: glyph,
            lineHeight: glyph * 1.15,
            color: connected ? colors.accentInk : colors.moss,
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
    borderWidth: StyleSheet.hairlineWidth,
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
