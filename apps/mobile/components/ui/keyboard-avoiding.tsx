import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  View,
  type KeyboardAvoidingViewProps,
} from "react-native";

import { usesNativeKeyboardAvoiding } from "@/lib/keyboard-inset";

/**
 * `KeyboardAvoidingView` on iOS; a plain `View` on Android and web.
 *
 * Android already pads for the IME through `useKeyboardInset`, so mounting
 * `KeyboardAvoidingView` there only added RN 0.88's unconditional
 * `componentDidMount` `setState` and could trigger "Maximum update depth
 * exceeded" while a screen mounted after a share-intent resume. See
 * `usesNativeKeyboardAvoiding` in `lib/keyboard-inset.ts`.
 */
export function KeyboardAvoider({
  behavior = "padding",
  children,
  ...props
}: KeyboardAvoidingViewProps & { children?: ReactNode }) {
  if (!usesNativeKeyboardAvoiding(Platform.OS)) {
    const {
      keyboardVerticalOffset: _keyboardVerticalOffset,
      contentContainerStyle: _contentContainerStyle,
      enabled: _enabled,
      ...viewProps
    } = props;
    return <View {...viewProps}>{children}</View>;
  }
  return (
    <KeyboardAvoidingView behavior={behavior} {...props}>
      {children}
    </KeyboardAvoidingView>
  );
}
