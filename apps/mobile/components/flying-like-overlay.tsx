import { useReducedMotion } from "@/lib/reduced-motion";
import { motion } from "@/lib/motion";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import {
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import {
  appendFlyingLike,
  defaultFlyingLikeTarget,
  FLYING_LIKE_APPEAR_MS,
  FLYING_LIKE_ARRIVE_MS,
  FLYING_LIKE_MAX_CONCURRENT,
  FLYING_LIKE_MS,
  FLYING_LIKE_SIZE,
  FLYING_LIKE_TAIL_MS,
  FLYING_LIKE_TIMELINE,
  isValidFlyingLikePoint,
  normalizeFlyingLikeDuration,
  subscribeFlyingLikes,
  type FlyingLikePoint,
  type FlyingLikeRequest,
} from "@/lib/flying-like";

/**
 * Overlay that draws TikTok-style flying hearts. Mount once next to
 * `ReactionBurst` at the workspace root; rows and feed cards call
 * `fireFlyingLike({ from, to, emoji })` with window coordinates.
 *
 * Several flights may be alive at once (capped at 6). Every glyph owns its
 * own Reanimated progress value, driven linearly on the UI thread while
 * `useAnimatedStyle` evaluates the exact timeline from `lib/flying-like.ts`.
 * The overlay is `pointerEvents="none"` and never intercepts taps.
 *
 * Reduced motion drops requests here too, so a setting change mid-flight or a
 * stale caller can never animate; callers pulse the target instead.
 */

const ARRIVE_FRACTION = FLYING_LIKE_ARRIVE_MS / FLYING_LIKE_MS;
const TAIL_FRACTION = FLYING_LIKE_TAIL_MS / FLYING_LIKE_MS;

function wClamp01(value: number): number {
  "worklet";
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function wLerp(from: number, to: number, progress: number): number {
  "worklet";
  return from + (to - from) * progress;
}

function wEaseOutCubic(t: number): number {
  "worklet";
  const inverse = 1 - t;
  return 1 - inverse * inverse * inverse;
}

function wEaseInQuad(t: number): number {
  "worklet";
  return t * t;
}

function wQuadraticBezier(
  from: number,
  control: number,
  to: number,
  t: number,
): number {
  "worklet";
  const inverse = 1 - t;
  return inverse * inverse * from + 2 * inverse * t * control + t * t * to;
}

function wControlX(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): number {
  "worklet";
  const dx = toX - fromX;
  const dy = toY - fromY;
  const length = Math.hypot(dx, dy);
  const height = FLYING_LIKE_TIMELINE.arcHeight;
  const midX = (fromX + toX) / 2;
  if (length < 1e-6) return midX;
  let nx = -dy / length;
  let ny = dx / length;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  if (ny > -0.25) {
    nx = nx * 0.3;
    ny = ny * 0.3 - 0.7;
    const norm = Math.hypot(nx, ny) || 1;
    // Only the x component is needed here; the norm uses both.
    nx /= norm;
  }
  return midX + nx * height;
}

function wControlY(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): number {
  "worklet";
  const dx = toX - fromX;
  const dy = toY - fromY;
  const length = Math.hypot(dx, dy);
  const height = FLYING_LIKE_TIMELINE.arcHeight;
  const midY = (fromY + toY) / 2;
  if (length < 1e-6) return midY - height;
  let nx = -dy / length;
  let ny = dx / length;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  if (ny > -0.25) {
    nx = nx * 0.3;
    ny = ny * 0.3 - 0.7;
    const norm = Math.hypot(nx, ny) || 1;
    ny /= norm;
  }
  return midY + ny * height;
}

interface LiveFlight {
  id: number;
  emoji: string;
  from: FlyingLikePoint;
  to: FlyingLikePoint;
  durationMs: number;
  onArrive?: () => void;
}

export type FlyingLikeOverlayViewHandle = ComponentRef<typeof View>;

interface FlightGlyphProps {
  emoji: string;
  from: FlyingLikePoint;
  to: FlyingLikePoint;
  durationMs: number;
  size: number;
  onArrive?: () => void;
  onDone: () => void;
}

function FlightGlyph({
  emoji,
  from,
  to,
  durationMs,
  size,
  onArrive,
  onDone,
}: FlightGlyphProps) {
  const progress = useSharedValue(0);
  const onArriveRef = useRef(onArrive);
  const onDoneRef = useRef(onDone);
  onArriveRef.current = onArrive;
  onDoneRef.current = onDone;
  const notifyArrive = useCallback(() => {
    onArriveRef.current?.();
  }, []);
  const notifyDone = useCallback(() => {
    onDoneRef.current();
  }, []);

  const totalMs = normalizeFlyingLikeDuration(durationMs);
  const scaleDuration = totalMs / FLYING_LIKE_MS;
  const arriveMs = FLYING_LIKE_ARRIVE_MS * scaleDuration;
  const tailMs = FLYING_LIKE_TAIL_MS * scaleDuration;

  useEffect(() => {
    progress.value = 0;
    progress.value = withSequence(
      withTiming(
        ARRIVE_FRACTION,
        { duration: arriveMs, easing: motion.easing.linear },
        (finished) => {
          if (finished) runOnJS(notifyArrive)();
        },
      ),
      withTiming(
        1,
        { duration: tailMs, easing: motion.easing.linear },
        (finished) => {
          if (finished) runOnJS(notifyDone)();
        },
      ),
    );
  }, [arriveMs, notifyArrive, notifyDone, progress, tailMs]);

  const fromX = from.x;
  const fromY = from.y;
  const toX = to.x;
  const toY = to.y;

  const glyphStyle = useAnimatedStyle(() => {
    const elapsed = progress.value * totalMs;
    const appearMs = FLYING_LIKE_APPEAR_MS * scaleDuration;
    const holdMs = FLYING_LIKE_TIMELINE.hold * scaleDuration;
    const flyMs = FLYING_LIKE_TIMELINE.fly * scaleDuration;
    const flyStart = appearMs + holdMs;
    const arriveAt = flyStart + flyMs;

    if (elapsed < appearMs) {
      const peakAt = appearMs * FLYING_LIKE_TIMELINE.peakAt;
      const opacity = wLerp(
        FLYING_LIKE_TIMELINE.opacity.from,
        FLYING_LIKE_TIMELINE.opacity.peak,
        wEaseOutCubic(wClamp01(elapsed / Math.max(1, peakAt))),
      );
      const scale =
        elapsed < peakAt
          ? wLerp(
              FLYING_LIKE_TIMELINE.scale.from,
              FLYING_LIKE_TIMELINE.scale.peak,
              wEaseOutCubic(wClamp01(elapsed / Math.max(1, peakAt))),
            )
          : wLerp(
              FLYING_LIKE_TIMELINE.scale.peak,
              FLYING_LIKE_TIMELINE.scale.settle,
              wEaseOutCubic(
                wClamp01((elapsed - peakAt) / Math.max(1, appearMs - peakAt)),
              ),
            );
      return {
        opacity,
        transform: [
          { translateX: fromX - size / 2 },
          { translateY: fromY - size / 2 },
          { rotate: "0deg" },
          { scale },
        ],
      };
    }

    if (elapsed < flyStart) {
      return {
        opacity: FLYING_LIKE_TIMELINE.opacity.peak,
        transform: [
          { translateX: fromX - size / 2 },
          { translateY: fromY - size / 2 },
          { rotate: "0deg" },
          { scale: FLYING_LIKE_TIMELINE.scale.settle },
        ],
      };
    }

    if (elapsed < arriveAt) {
      const raw = wClamp01((elapsed - flyStart) / Math.max(1, flyMs));
      const q = wEaseOutCubic(raw);
      const fadeStart =
        1 - FLYING_LIKE_TIMELINE.fadeTailMs / FLYING_LIKE_TIMELINE.fly;
      const opacity =
        raw <= fadeStart
          ? wLerp(
              FLYING_LIKE_TIMELINE.opacity.peak,
              FLYING_LIKE_TIMELINE.opacity.fade,
              raw / fadeStart,
            )
          : wLerp(
              FLYING_LIKE_TIMELINE.opacity.fade,
              FLYING_LIKE_TIMELINE.opacity.gone,
              wEaseInQuad(wClamp01((raw - fadeStart) / (1 - fadeStart))),
            );
      const controlX = wControlX(fromX, fromY, toX, toY);
      const controlY = wControlY(fromX, fromY, toX, toY);
      const x = wQuadraticBezier(fromX, controlX, toX, q);
      const y = wQuadraticBezier(fromY, controlY, toY, q);
      const rotation = wLerp(
        FLYING_LIKE_TIMELINE.rotation.from,
        FLYING_LIKE_TIMELINE.rotation.to,
        q,
      );
      return {
        opacity,
        transform: [
          { translateX: x - size / 2 },
          { translateY: y - size / 2 },
          { rotate: `${rotation}deg` },
          {
            scale: wLerp(
              FLYING_LIKE_TIMELINE.scale.settle,
              FLYING_LIKE_TIMELINE.scale.land,
              q,
            ),
          },
        ],
      };
    }

    const elapsedTail = wClamp01(
      (elapsed - arriveAt) / Math.max(1, FLYING_LIKE_TIMELINE.tail * scaleDuration),
    );
    const tailScale = wLerp(
      FLYING_LIKE_TIMELINE.scale.land,
      FLYING_LIKE_TIMELINE.scale.gone,
      elapsedTail,
    );
    return {
      opacity: FLYING_LIKE_TIMELINE.opacity.gone,
      transform: [
        { translateX: toX - size / 2 },
        { translateY: toY - size / 2 },
        { rotate: `${FLYING_LIKE_TIMELINE.rotation.to}deg` },
        { scale: tailScale },
      ],
    };
  });

  return (
    <Animated.View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.glyph,
        { width: size, height: size },
        glyphStyle,
      ]}
    >
      <Text
        accessible={false}
        allowFontScaling={false}
        style={[
          styles.emoji,
          { fontSize: size, lineHeight: Math.round(size * 1.2) },
        ]}
      >
        {emoji}
      </Text>
    </Animated.View>
  );
}

export interface FlyingLikeOverlayProps {
  /** Glyph box / emoji size in dp. Defaults to `FLYING_LIKE_SIZE` (96). */
  size?: number;
}

export function FlyingLikeOverlay({
  size = FLYING_LIKE_SIZE,
}: FlyingLikeOverlayProps) {
  const reducedMotion = useReducedMotion();
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;

  const hostRef = useRef<FlyingLikeOverlayViewHandle>(null);
  const metricsRef = useRef<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const nextId = useRef(0);
  const [flights, setFlights] = useState<LiveFlight[]>([]);
  const flightsRef = useRef<LiveFlight[]>([]);
  const arrivedIdsRef = useRef<Set<number>>(new Set());

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    metricsRef.current = { x: 0, y: 0, width, height };
    hostRef.current?.measureInWindow((x, y, measuredWidth, measuredHeight) => {
      metricsRef.current = {
        x,
        y,
        width: measuredWidth || width,
        height: measuredHeight || height,
      };
    });
  }, []);

  const handleRequest = useCallback((request: FlyingLikeRequest) => {
    if (reducedRef.current) return;
    const metrics = metricsRef.current;
    const originX = metrics ? metrics.x : 0;
    const originY = metrics ? metrics.y : 0;
    const toWindow = request.to ?? defaultFlyingLikeTarget(request.from);
    const fromLocal = {
      x: request.from.x - originX,
      y: request.from.y - originY,
    };
    const toLocal = { x: toWindow.x - originX, y: toWindow.y - originY };
    if (
      !isValidFlyingLikePoint(fromLocal) ||
      !isValidFlyingLikePoint(toLocal)
    ) {
      return;
    }
    nextId.current += 1;
    const id = nextId.current;
    const flight: LiveFlight = {
      id,
      emoji: request.emoji ?? "❤️",
      from: fromLocal,
      to: toLocal,
      durationMs: normalizeFlyingLikeDuration(request.duration),
      onArrive: request.onArrive,
    };
    const current = flightsRef.current;
    const next = appendFlyingLike(current, flight);
    const evicted =
      current.length >= FLYING_LIKE_MAX_CONCURRENT ? current[0] : undefined;
    flightsRef.current = next;
    setFlights(next);
    if (evicted) {
      // An evicted flight will never reach its Reanimated callback; still
      // pulse its target once so rapid taps never swallow the landing cue.
      if (!arrivedIdsRef.current.has(evicted.id)) {
        arrivedIdsRef.current.add(evicted.id);
        evicted.onArrive?.();
      }
    }
  }, []);

  useEffect(() => subscribeFlyingLikes(handleRequest), [handleRequest]);

  useEffect(() => {
    if (!reducedMotion) return;
    flightsRef.current = [];
    arrivedIdsRef.current.clear();
    setFlights([]);
  }, [reducedMotion]);

  const dismiss = useCallback((id: number) => {
    arrivedIdsRef.current.delete(id);
    const current = flightsRef.current;
    if (!current.some((flight) => flight.id === id)) return;
    const next = current.filter((flight) => flight.id !== id);
    flightsRef.current = next;
    setFlights(next);
  }, []);

  return (
    <View
      ref={hostRef}
      onLayout={onLayout}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}
    >
      {flights.map((flight) => (
        <FlightGlyph
          key={flight.id}
          emoji={flight.emoji}
          from={flight.from}
          to={flight.to}
          durationMs={flight.durationMs}
          size={size}
          onArrive={() => {
            if (arrivedIdsRef.current.has(flight.id)) return;
            arrivedIdsRef.current.add(flight.id);
            flight.onArrive?.();
          }}
          onDone={() => dismiss(flight.id)}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  glyph: {
    position: "absolute",
    left: 0,
    top: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  emoji: {
    textAlign: "center",
    textAlignVertical: "center",
    includeFontPadding: false,
  },
});
