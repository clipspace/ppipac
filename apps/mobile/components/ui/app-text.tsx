import { Text, type TextProps, type TextStyle } from "react-native";

import { colors, fonts, type as scale } from "@/lib/theme";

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
  | "button";

const styles: Record<TextVariant, TextStyle> = {
  display: {
    fontFamily: fonts.uiSemibold,
    fontSize: scale.display,
    lineHeight: scale.display * 1.05,
    letterSpacing: -1.1,
    color: colors.ink,
  },
  title: {
    fontFamily: fonts.uiSemibold,
    fontSize: scale.title,
    lineHeight: scale.title * 1.15,
    letterSpacing: -0.6,
    color: colors.ink,
  },
  section: {
    fontFamily: fonts.uiSemibold,
    fontSize: scale.section,
    lineHeight: scale.section * 1.25,
    letterSpacing: -0.2,
    color: colors.ink,
  },
  body: {
    fontFamily: fonts.ui,
    fontSize: scale.body,
    lineHeight: scale.body * 1.45,
    color: colors.ink,
  },
  meta: {
    fontFamily: fonts.ui,
    fontSize: scale.meta,
    lineHeight: scale.meta * 1.4,
    color: colors.moss,
  },
  micro: {
    fontFamily: fonts.ui,
    fontSize: scale.micro,
    lineHeight: scale.micro * 1.4,
    color: colors.moss,
  },
  label: {
    fontFamily: fonts.uiMedium,
    fontSize: scale.meta,
    lineHeight: scale.meta * 1.35,
    color: colors.moss,
  },
  reading: {
    fontFamily: fonts.reading,
    fontSize: scale.message,
    lineHeight: scale.message * 1.6,
    color: colors.ink,
  },
  readingTitle: {
    fontFamily: fonts.reading,
    fontSize: scale.title,
    lineHeight: scale.title * 1.3,
    color: colors.ink,
  },
  statement: {
    fontFamily: fonts.reading,
    fontSize: 21,
    lineHeight: 31,
    color: colors.ink,
  },
  button: {
    fontFamily: fonts.uiMedium,
    fontSize: scale.body,
    lineHeight: scale.body * 1.3,
    color: colors.ink,
  },
};

interface AppTextProps extends TextProps {
  variant?: TextVariant;
  color?: string;
}

export function AppText({
  variant = "body",
  color,
  style,
  children,
  ...rest
}: AppTextProps) {
  return (
    <Text
      {...rest}
      style={[styles[variant], color ? { color } : null, style]}
      allowFontScaling
    >
      {children}
    </Text>
  );
}
