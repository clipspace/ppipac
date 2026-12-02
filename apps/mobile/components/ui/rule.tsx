import { View, type ViewStyle } from "react-native";

import { colors } from "@/lib/theme";

export function Rule({
  color = colors.rule,
  vertical = false,
  style,
}: {
  color?: string;
  vertical?: boolean;
  style?: ViewStyle;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        vertical
          ? { width: 1, alignSelf: "stretch", backgroundColor: color }
          : { height: 1, alignSelf: "stretch", backgroundColor: color },
        style,
      ]}
    />
  );
}
