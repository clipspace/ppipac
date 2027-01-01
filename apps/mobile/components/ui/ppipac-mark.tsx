import Svg, { Circle, Path } from "react-native-svg";

import { colors } from "@/lib/theme";

/**
 * The ppipac spectacles, drawn from the current app-icon geometry instead of
 * loading a raster. One stroke colour keeps it readable on any palette; pass
 * the ink/accent chosen for the current ground.
 */
export function PpipacMark({
  width = 128,
  color = colors.accent,
}: {
  width?: number;
  color?: string;
}) {
  const height = Math.round((width * 384) / 944);
  return (
    <Svg
      width={width}
      height={height}
      viewBox="40 320 944 384"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Circle
        cx={304.9}
        cy={512}
        r={150.4}
        fill="none"
        stroke={color}
        strokeWidth={50.1}
      />
      <Circle
        cx={719.1}
        cy={512}
        r={150.4}
        fill="none"
        stroke={color}
        strokeWidth={50.1}
      />
      <Path
        d="M420.4 415 Q512 385.6 603.6 415"
        fill="none"
        stroke={color}
        strokeWidth={45.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M189.4 415 H80.4"
        fill="none"
        stroke={color}
        strokeWidth={50.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M834.6 415 H943.6"
        fill="none"
        stroke={color}
        strokeWidth={50.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
