//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useRef, useState } from "react";
import { Dimensions, Keyboard, Platform } from "react-native";

import { keyboardCoveredHeight } from "./keyboard-inset";

/**
 * Points of the screen covered by the on-screen keyboard, or 0 when it is
 * closed — including the navigation bar the IME sits above.
 *
 * This is the app's one keyboard measurement. The chat screen pads its column
 * with it and does not wrap the list in a `KeyboardAvoidingView`, so the offset
 * is applied exactly once, on both platforms. A container that already excludes
 * the bottom safe area (a `Screen` with the `bottom` edge) must not add the
 * whole value; see `chatKeyboardPadding` in `keyboard-inset.ts`.
 *
 * Android re-emits `keyboardDidShow` when the IME changes height while open
 * (the suggestion strip appearing, an emoji panel swap), so one listener covers
 * show *and* resize. iOS gets the `will` events so the padding is in place
 * before the IME finishes sliding in.
 *
 * @param bottomInset Bottom safe-area inset of the screen, if known. It is not
 *   required — `keyboardCoveredHeight` recovers the bar from the screen
 *   measurement — but it makes the value exact on devices that report a short
 *   `endCoordinates.screenY`.
 */
export function useKeyboardCoveredInset(bottomInset = 0): number {
  const [inset, setInset] = useState(0);
  // Read by the listener, so a bar that changes (rotation, nav-mode switch) does
  // not re-subscribe it. Assigning during render is safe: nothing reads it here.
  const bottomRef = useRef(bottomInset);
  bottomRef.current = bottomInset;

  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const show = Keyboard.addListener(showEvent, (event) => {
      setInset(
        keyboardCoveredHeight({
          height: event.endCoordinates.height,
          screenY: event.endCoordinates.screenY,
          screenHeight: Dimensions.get("screen").height,
          bottomInset: bottomRef.current,
        }),
      );
    });
    const hide = Keyboard.addListener(hideEvent, () => setInset(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return inset;
}

/**
 * Height of the on-screen keyboard in points, or 0 when it is closed.
 *
 * This is React Native's `endCoordinates.height`, which excludes the navigation
 * bar: it is the right value only for a container that already excludes the
 * bars itself (a `Screen` with `edges={["top", "bottom"]}`). A container that
 * reaches the bottom of the screen needs {@link useKeyboardCoveredInset}
 * instead, or its last few points stay under the keyboard.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);

  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const show = Keyboard.addListener(showEvent, (event) => {
      setInset(event.endCoordinates.height);
    });
    const hide = Keyboard.addListener(hideEvent, () => setInset(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return inset;
}
