import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

import { storyDragOutcome, type StoryDragAxis } from "./feed-gestures";
import { storyPanCallbacks } from "./story-pan";

/**
 * Runs React Native's own PanResponder.js, not a copy of it: what the grant
 * does to the gesture state is exactly what these tests are about.
 */
const nodeRequire = createRequire(import.meta.url);
const babel = nodeRequire("@babel/core") as {
  transformSync: (code: string, options: object) => { code: string };
};

function loadFlowModule(path: string): Record<string, unknown> {
  const { code } = babel.transformSync(readFileSync(path, "utf8"), {
    babelrc: false,
    configFile: false,
    filename: path,
    presets: [nodeRequire.resolve("babel-preset-expo")],
    caller: { name: "metro", platform: "android", bundler: "metro" },
  });
  const module = { exports: {} as Record<string, unknown> };
  const load = (id: string) =>
    id.startsWith(".")
      ? loadFlowModule(`${join(dirname(path), id).replace(/\.js$/, "")}.js`)
      : nodeRequire(id);
  new Function("require", "module", "exports", code)(load, module, module.exports);
  return module.exports;
}

const reactNative = dirname(nodeRequire.resolve("react-native/package.json"));
const PanResponder = loadFlowModule(
  join(reactNative, "Libraries/Interaction/PanResponder.js"),
).default as {
  create: (config: object) => {
    panHandlers: Record<string, (event: unknown) => unknown>;
  };
};

/** Feeds touches through the responder negotiation the way React Native does. */
function drag(points: Array<[number, number]>) {
  const calls: {
    starts: number;
    moves: Array<[StoryDragAxis, number, number]>;
    outcome: string | null;
  } = { starts: 0, moves: [], outcome: null };
  const { panHandlers } = PanResponder.create(
    storyPanCallbacks({
      width: () => 400,
      onStart: () => {
        calls.starts += 1;
      },
      onDrag: (axis, dx, dy) => calls.moves.push([axis, dx, dy]),
      onRelease: (axis, release) => {
        calls.outcome = storyDragOutcome(axis, release, {
          hasNext: true,
          hasPrevious: true,
        });
      },
      onCancel: () => {},
    }),
  );
  let time = 1_000;
  let last = points[0]!;
  const event = ([x, y]: [number, number], active: boolean) => {
    const previous = last;
    last = [x, y];
    const previousTime = time;
    time += 100;
    return {
      nativeEvent: { touches: active ? [{}] : [] },
      touchHistory: {
        numberActiveTouches: active ? 1 : 0,
        indexOfSingleActiveTouch: 0,
        mostRecentTimeStamp: time,
        touchBank: [
          {
            touchActive: active,
            currentPageX: x,
            currentPageY: y,
            currentTimeStamp: time,
            previousPageX: previous[0],
            previousPageY: previous[1],
            previousTimeStamp: previousTime,
          },
        ],
      },
    };
  };
  panHandlers.onStartShouldSetResponderCapture!(event(points[0]!, true));
  let owned = false;
  for (const point of points.slice(1)) {
    const move = event(point, true);
    if (owned) {
      panHandlers.onResponderMove!(move);
    } else if (
      panHandlers.onMoveShouldSetResponderCapture!(move) ||
      panHandlers.onMoveShouldSetResponder!(move)
    ) {
      owned = true;
      panHandlers.onResponderGrant!(move);
    }
  }
  if (owned) panHandlers.onResponderRelease!(event(last, false));
  return calls;
}

describe("story drag through React Native's PanResponder", () => {
  it("follows a downward drag and closes", () => {
    const calls = drag([[200, 200], [201, 220], [202, 290], [202, 360]]);
    expect(calls.starts).toBe(1);
    expect(calls.moves.map(([axis]) => axis)).toEqual(["vertical", "vertical"]);
    expect(calls.moves.at(-1)?.[2]).toBe(140);
    expect(calls.outcome).toBe("close");
  });

  it("goes to the next and the previous person", () => {
    expect(drag([[300, 300], [280, 301], [180, 302]]).outcome).toBe("next");
    expect(drag([[100, 300], [120, 301], [230, 302]]).outcome).toBe("previous");
  });

  it("springs back after a short drag", () => {
    expect(drag([[200, 200], [200, 220], [200, 240]]).outcome).toBe("none");
  });

  it("never claims a sideways drag from the screen edge", () => {
    expect(drag([[5, 300], [60, 300], [250, 300]])).toEqual({
      starts: 0,
      moves: [],
      outcome: null,
    });
  });
});
