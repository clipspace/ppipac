//Co-created by ai DeepSeek V4.1 Flash 1017
import { useMemo } from "react";
import Svg, { Circle, Path } from "react-native-svg";

import { fractionArc, wavyArcPath } from "@/lib/progress-ring";
import { colors } from "@/lib/theme";

/**
 * The updater's progress ring: a quiet circle with a wavy arc drawn over it.
 * Geometry lives in `lib/progress-ring.ts`; this file only picks colours and
 * sizes so the same shape is testable without a screen.
 */
export function ProgressRing({
  size,
  fraction,
  stroke = 10,
  color = colors.signal,
  track = colors.edge,
  amplitude,
  wavelength,
}: {
  size: number;
  /** 0..1; anything else is clamped. */
  fraction: number;
  stroke?: number;
  color?: string;
  track?: string;
  amplitude?: number;
  wavelength?: number;
}) {
  const centre = size / 2;
  const wobble = amplitude ?? Math.max(2, stroke * 0.55);
  const radius = centre - stroke / 2 - wobble - 1;

  const path = useMemo(
    () =>
      wavyArcPath({
        cx: centre,
        cy: centre,
        radius,
        ...fractionArc(fraction),
        amplitude: wobble,
        wavelength: wavelength ?? stroke * 4,
        steps: 360,
      }),
    [centre, fraction, radius, wobble, wavelength, stroke],
  );

  return (
    <Svg width={size} height={size} accessibilityElementsHidden>
      <Circle
        cx={centre}
        cy={centre}
        r={radius}
        stroke={track}
        strokeWidth={stroke}
        fill="none"
      />
      {fraction > 0 ? (
        <Path
          d={path}
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
        />
      ) : null}
    </Svg>
  );
}
