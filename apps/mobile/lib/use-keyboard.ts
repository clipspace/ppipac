//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useState } from "react";
import { Keyboard, Platform } from "react-native";

/**
 * Height of the on-screen keyboard, in points, or 0 when it is closed.
 *
 * Android ignores `adjustResize` once the app is edge-to-edge (SDK 54), and
 * `KeyboardAvoidingView` then does not shrink reliably — its `height` behavior
 * left the quick-PIN fields and now chat bubbles under the keys. Views pinned
 * to the bottom have to pad themselves by the IME height instead. iOS keeps
 * using `KeyboardAvoidingView`, so this stays 0 there.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      setInset(event.endCoordinates.height);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setInset(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return inset;
}
