import type { PanResponderCallbacks, PanResponderGestureState } from "react-native";

import { storyDragAxis, type StoryDragAxis } from "./feed-gestures";

export interface StoryPanRelease {
  dx: number;
  dy: number;
  vx: number;
  vy: number;
}

/**
 * PanResponder callbacks for dragging a story.
 *
 * The axis has to be decided while the responder is still being negotiated:
 * React Native resets `dx`/`dy` to zero right before `onPanResponderGrant`, so
 * asking again there always answers "not a drag".
 */
export function storyPanCallbacks(handlers: {
  width: () => number;
  onStart: () => void;
  onDrag: (axis: StoryDragAxis, dx: number, dy: number) => void;
  onRelease: (axis: StoryDragAxis | null, drag: StoryPanRelease) => void;
  onCancel: () => void;
}): PanResponderCallbacks {
  let axis: StoryDragAxis | null = null;
  const claims = (_: unknown, gesture: PanResponderGestureState) => {
    axis = storyDragAxis({
      dx: gesture.dx,
      dy: gesture.dy,
      // `x0` is set only once the touch is owned, so the start is derived.
      startX: gesture.moveX - gesture.dx,
      width: handlers.width(),
    });
    return axis !== null;
  };
  return {
    onMoveShouldSetPanResponder: claims,
    onMoveShouldSetPanResponderCapture: claims,
    onPanResponderGrant: () => handlers.onStart(),
    onPanResponderMove: (_, gesture) => {
      if (axis) handlers.onDrag(axis, gesture.dx, gesture.dy);
    },
    onPanResponderRelease: (_, { dx, dy, vx, vy }) => {
      const released = axis;
      axis = null;
      handlers.onRelease(released, { dx, dy, vx, vy });
    },
    onPanResponderTerminate: () => {
      axis = null;
      handlers.onCancel();
    },
  };
}
