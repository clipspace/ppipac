import { Text, type TextProps, type TextStyle } from "react-native";

import { fonts, m3TypeScale, useThemeVersion, colors } from "@/lib/theme";

export type TextVariant =
  | "display"
  | "title"
  | "section"
  | "body"
  | "meta"
  | "micro"
  | "label"
  | "reading"
  | "readingTitle"
  | "statement"
  | "button"
  /* Canonical M3 type-scale names for new code. */
  | "displayLarge"
  | "displayMedium"
  | "displaySmall"
  | "headlineLarge"
  | "headlineMedium"
  | "headlineSmall"
  | "titleLarge"
  | "titleMedium"
  | "titleSmall"
  | "bodyLarge"
  | "bodyMedium"
  | "bodySmall"
  | "labelLarge"
  | "labelMedium"
  | "labelSmall";

const BASE: Record<TextVariant, { size: number; lineHeight: number; weight: 400 | 500; letterSpacing: number }> = {
  display: m3TypeScale.displaySmall,
  title: m3TypeScale.headlineMedium,
  section: m3TypeScale.titleLarge,
  body: m3TypeScale.bodyLarge,
  meta: m3TypeScale.bodyMedium,
  micro: m3TypeScale.bodySmall,
  label: m3TypeScale.labelLarge,
  reading: m3TypeScale.bodyLarge,
  readingTitle: m3TypeScale.titleLarge,
  statement: m3TypeScale.titleLarge,
  button: m3TypeScale.labelLarge,
  displayLarge: m3TypeScale.displayLarge,
  displayMedium: m3TypeScale.displayMedium,
  displaySmall: m3TypeScale.displaySmall,
  headlineLarge: m3TypeScale.headlineLarge,
  headlineMedium: m3TypeScale.headlineMedium,
  headlineSmall: m3TypeScale.headlineSmall,
  titleLarge: m3TypeScale.titleLarge,
  titleMedium: m3TypeScale.titleMedium,
  titleSmall: m3TypeScale.titleSmall,
  bodyLarge: m3TypeScale.bodyLarge,
  bodyMedium: m3TypeScale.bodyMedium,
  bodySmall: m3TypeScale.bodySmall,
  labelLarge: m3TypeScale.labelLarge,
  labelMedium: m3TypeScale.labelMedium,
  labelSmall: m3TypeScale.labelSmall,
};

const DEFAULT_COLOR: Partial<Record<TextVariant, keyof typeof colors>> = {
  meta: "onSurfaceVariant",
  micro: "onSurfaceVariant",
  label: "onSurfaceVariant",
  bodyMedium: "onSurfaceVariant",
  bodySmall: "onSurfaceVariant",
  labelLarge: "onSurfaceVariant",
  labelMedium: "onSurfaceVariant",
  labelSmall: "onSurfaceVariant",
};

interface AppTextProps extends TextProps {
  variant?: TextVariant;
  color?: string;
}

/**
 * M3 typeset text (docs/M3-DESIGN.md §2.1–§2.2). Legacy variant names map onto
 * the nearest M3 type-scale token; canonical M3 names are also accepted.
 * `allowFontScaling` stays on so OS font scaling / 200% text works.
 */
export function AppText({
  variant = "body",
  color,
  style,
  children,
  ...rest
}: AppTextProps) {
  useThemeVersion();
  const scale = BASE[variant];
  const colorKey = DEFAULT_COLOR[variant] ?? "onSurface";
  const base: TextStyle = {
    fontFamily: fonts.family,
    fontSize: scale.size,
    lineHeight: scale.lineHeight,
    fontWeight: scale.weight === 500 ? "500" : "400",
    letterSpacing: scale.letterSpacing,
    color: (color ?? colors[colorKey] ?? colors.onSurface) as string,
  };
  return (
    <Text
      {...rest}
      style={[base, style]}
      allowFontScaling
    >
      {children}
    </Text>
  );
}
