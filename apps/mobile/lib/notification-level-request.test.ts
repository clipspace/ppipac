import { describe, expect, it } from "vitest";

import {
  MuteRequestCoordinator,
  rollbackNotificationLevel,
} from "./notification-level-request";
import type { BetaChat } from "./types";

function chat(overrides: Partial<BetaChat> = {}): BetaChat {
  return {
    id: "c1",
    title: "Chat",
    kind: "group",
    avatar_url: null,
    last_message_at: null,
    unread_count: 0,
    archived: false,
    muted: false,
    source: "whatsapp",
    last_message_preview: null,
    account_id: "acc1",
    notification_level: "all",
    muted_until: null,
    ...overrides,
  };
}

describe("MuteRequestCoordinator", () => {
  it("tracks the active request and its optimistic chat", () => {
    const coordinator = new MuteRequestCoordinator();
    const original = chat();
    const request = coordinator.start(original, "none");
    expect(request.optimistic.notification_level).toBe("none");
    expect(request.optimistic.muted).toBe(true);
    expect(coordinator.isCurrent(request, "c1")).toBe(true);
    expect(coordinator.finish(request, "c1")).toBe(true);
    expect(coordinator.isCurrent(request, "c1")).toBe(false);
  });

  it("ignores a request after the sheet is reset (close/reopen/chat switch)", () => {
    const coordinator = new MuteRequestCoordinator();
    const request = coordinator.start(chat(), "mentions");
    coordinator.reset();
    expect(coordinator.isCurrent(request, "c1")).toBe(false);
    expect(coordinator.finish(request, "c1")).toBe(false);
  });

  it("treats a chat change as stale even before the effect resets", () => {
    const coordinator = new MuteRequestCoordinator();
    const request = coordinator.start(chat(), "none");
    expect(coordinator.isCurrent(request, "c2")).toBe(false);
    expect(coordinator.finish(request, "c2")).toBe(false);
    expect(coordinator.finish(request, null)).toBe(false);
  });

  it("supersedes an earlier request without letting it clear the newer one", () => {
    const coordinator = new MuteRequestCoordinator();
    const first = coordinator.start(chat(), "none");
    const second = coordinator.start(chat(), "mentions");
    expect(coordinator.isCurrent(first, "c1")).toBe(false);
    expect(coordinator.finish(first, "c1")).toBe(false);
    expect(coordinator.isCurrent(second, "c1")).toBe(true);
    expect(coordinator.finish(second, "c1")).toBe(true);
  });

  it("starts a fresh epoch after reset so old tokens never match", () => {
    const coordinator = new MuteRequestCoordinator();
    const first = coordinator.start(chat(), "none");
    coordinator.reset();
    const second = coordinator.start(chat(), "all");
    expect(first.token).not.toBe(second.token);
    expect(first.epoch).not.toBe(second.epoch);
    expect(coordinator.isCurrent(first, "c1")).toBe(false);
    expect(coordinator.isCurrent(second, "c1")).toBe(true);
  });
});

describe("rollbackNotificationLevel", () => {
  it("restores the original chat when the cache still holds the optimistic state", () => {
    const original = chat({ notification_level: "all", muted: false, muted_until: null });
    const coordinator = new MuteRequestCoordinator();
    const request = coordinator.start(original, "none");
    expect(
      rollbackNotificationLevel(request.optimistic, request.optimistic, original),
    ).toBe(original);
  });

  it("keeps a newer realtime cache value instead of rolling it back", () => {
    const original = chat({ notification_level: "all", muted: false, muted_until: null });
    const coordinator = new MuteRequestCoordinator();
    const request = coordinator.start(original, "none");
    const newer = chat({ notification_level: "mentions", muted: false, muted_until: null });
    expect(
      rollbackNotificationLevel(newer, request.optimistic, original),
    ).toBeNull();
    const stillMutedLater = chat({
      notification_level: "none",
      muted: true,
      muted_until: "2026-12-24T00:00:00.000Z",
    });
    expect(
      rollbackNotificationLevel(stillMutedLater, request.optimistic, original),
    ).toBeNull();
  });

  it("does nothing when the chat is missing or a different chat", () => {
    const original = chat();
    const coordinator = new MuteRequestCoordinator();
    const request = coordinator.start(original, "none");
    expect(rollbackNotificationLevel(null, request.optimistic, original)).toBeNull();
    expect(
      rollbackNotificationLevel(
        chat({ id: "c2", notification_level: "none", muted: true }),
        request.optimistic,
        original,
      ),
    ).toBeNull();
  });
});
