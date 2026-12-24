import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";

import { colors } from "@/lib/theme";

export function Screen({
  children,
  edges = ["top"],
  style,
}: {
  children: ReactNode;
  edges?: Edge[];
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <SafeAreaView edges={edges} style={[styles.screen, style]}>
      {children}
    </SafeAreaView>
  );
}

export function Pane({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.pane, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  /* The wall, not `paper`: they are equal in every shipped palette (so ppipac
   * is byte-identical), but a mode now owns its chat background through the
   * palette's `wall`, and the token is no longer dead. */
  screen: { flex: 1, backgroundColor: colors.wall },
  pane: { flex: 1, backgroundColor: colors.wall },
});
