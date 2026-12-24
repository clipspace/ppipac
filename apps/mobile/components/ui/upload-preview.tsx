import { StyleSheet, View } from "react-native";

import { m3Media, m3Colors, withAlpha, createStyles, useThemeVersion, colors , radius } from "@/lib/theme";
import { ringFraction, type UploadState } from "@/lib/upload-preview";
import { Icon } from "./icons";
import { ProgressRing } from "./progress-ring";

/** Diameter of the outcome badge; the ring is laid out around it. */
const BADGE = 18;

/**
 * The layer drawn over a staged photo: the picture stays visible but dimmed,
 * a circular progress ring reports the upload, and a small badge marks the
 * outcome (a check when it lands, an alert when it fails).
 *
 * It never takes touches (`pointerEvents="none"`): the remove button and the
 * send action stay reachable while the photo is in flight.
 *
 * The ring is determinate, so there is nothing to spin; `ProgressRing` already
 * drops the travelling wave and the 300 ms catch-up when the system asks for
 * reduced motion, leaving just the static arc.
 */
export function UploadPreview({
  size,
  state,
}: {
  /** Ring diameter in points; the badge sits inside it. */
  size: number;
  state: UploadState;
}) {
  useThemeVersion();
  const failed = state.phase === "failed";
  const done = state.phase === "done";
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {!done ? <View style={[StyleSheet.absoluteFill, styles.dim]} /> : null}
      {!done ? (
        <View style={styles.centre}>
          <View style={{ width: size, height: size }}>
            <ProgressRing
              size={size}
              stroke={3}
              amplitude={0}
              fraction={ringFraction(state)}
              color={failed ? colors.danger : colors.signal}
              track={colors.outlineVariant}
            />
            {failed ? (
              <View
                style={[
                  styles.badge,
                  styles.badgeFailed,
                  {
                    position: "absolute",
                    top: (size - BADGE) / 2,
                    left: (size - BADGE) / 2,
                  },
                ]}
              >
                <Icon name="alert" size={12} color={m3Media.ink} />
              </View>
            ) : null}
          </View>
        </View>
      ) : null}
      {done ? (
        <View style={[styles.badge, styles.badgeDone, styles.badgeCorner]}>
          <Icon name="check" size={11} color={colors.ground} />
        </View>
      ) : null}
    </View>
  );
}

const styles = createStyles(() => ({
  /** A light dim: the photo is still recognisable under the ring. */
  dim: { backgroundColor: withAlpha(String(colors.scrim), 0.55), opacity: 0.5, borderRadius: radius.medium },
  centre: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    width: BADGE,
    height: BADGE,
    borderRadius: BADGE / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeDone: { backgroundColor: colors.signal },
  badgeFailed: { backgroundColor: colors.danger },
  badgeCorner: { position: "absolute", right: 2, bottom: 2 },
}));
