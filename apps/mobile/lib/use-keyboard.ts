//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useRef, useState } from "react";
import { Dimensions, Keyboard, Platform } from "react-native";

import { keyboardCoveredHeight } from "./keyboard-inset";

/**
 * Points of the screen covered by the on-screen keyboard, or 0 when it is
 * closed — including the navigation bar the IME sits above.
 *
 * Android ignores `adjustResize` once the app is edge-to-edge (SDK 54), so the
 * window never shrinks and `KeyboardAvoidingView` has nothing to do; a view
 * pinned to the bottom has to pad itself. Use this value for that padding on a
 * container that already reaches the bottom of the screen (a `Screen` with
 * `edges={["top"]}`, i.e. no bottom safe-area padding of its own).
 *
 * @param bottomInset Bottom safe-area inset of the screen, if known. It is not
 *   required — `keyboardCoveredHeight` recovers the bar from the screen
 *   measurement — but it makes the value exact on devices that report a short
 *   `endCoordinates.screenY`.
 *
 * iOS is unaffected: it returns 0 there and `KeyboardAvoidingView` keeps
 * handling the keyboard.
 */
export function useKeyboardCoveredInset(bottomInset = 0): number {
  const [inset, setInset] = useState(0);
  // Read by the listener, so a bar that changes (rotation, nav-mode switch) does
  // not re-subscribe it. Assigning during render is safe: nothing reads it here.
  const bottomRef = useRef(bottomInset);
  bottomRef.current = bottomInset;

  useEffect(() => {
    if (Platform.OS !== "android") return;
    // One listener covers show *and* resize: `ReactRootView` re-emits
    // `keyboardDidShow` when the IME's height changes while it stays open (the
    // suggestion strip appearing, an emoji panel swap), so there is no separate
    // frame-change event to track on Android.
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      setInset(
        keyboardCoveredHeight({
          height: event.endCoordinates.height,
          screenY: event.endCoordinates.screenY,
          screenHeight: Dimensions.get("screen").height,
          bottomInset: bottomRef.current,
        }),
      );
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setInset(0));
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
