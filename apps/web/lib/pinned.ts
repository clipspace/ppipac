import type { Message, PinnedMessageSummary } from "@ppipac/contracts";

/** Durations the server accepts for a pin, in seconds. */
export const PIN_DURATIONS = [
  { seconds: 86_400, label: "24 hours" },
  { seconds: 604_800, label: "7 days", isDefault: true },
  { seconds: 2_592_000, label: "30 days" },
] as const;

export const DEFAULT_PIN_DURATION_SECONDS = 604_800;
export const MAX_PINNED_MESSAGES = 3;

type PinWindow = Pick<PinnedMessageSummary, "pinned_until">;

function pinIsActive(pin: PinWindow, nowMs: number): boolean {
  if (pin.pinned_until == null) return true;
  const until = Date.parse(pin.pinned_until);
  if (Number.isNaN(until)) return false;
  return until > nowMs;
}

function pinTime(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Newest-first active pins, capped to the server's three-item summary. */
export function activePinnedMessages(
  pins: readonly PinnedMessageSummary[] | null | undefined,
  nowMs: number = Date.now(),
): PinnedMessageSummary[] {
  if (!Array.isArray(pins) || pins.length === 0) return [];
  return pins
    .filter(
      (pin) =>
        Boolean(pin) &&
        typeof pin.id === "string" &&
        pin.id !== "" &&
        pinIsActive(pin, nowMs),
    )
    .slice()
    .sort((left, right) => pinTime(right.pinned_at) - pinTime(left.pinned_at))
    .slice(0, MAX_PINNED_MESSAGES);
}

/** Wrap the pinned-banner index when stepping forward or backward. */
export function cyclePinIndex(
  current: number,
  count: number,
  delta: 1 | -1,
): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const base = Number.isFinite(current) ? Math.trunc(current) : 0;
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return (((base + step) % count) + count) % count;
}

/** Whether a message has an active pin at the given instant. */
export function isMessagePinnedAt(
  message: Pick<Message, "pinned_at" | "pinned_until"> & {
    deleted?: boolean;
  },
  nowMs: number = Date.now(),
): boolean {
  if (!message.pinned_at || message.deleted) return false;
  return pinIsActive({ pinned_until: message.pinned_until ?? null }, nowMs);
}
