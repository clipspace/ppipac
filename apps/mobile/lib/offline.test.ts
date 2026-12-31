import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  OFFLINE_ACTIONS,
  applyOutcome,
  classifyFailure,
  decideUnlockKey,
  formatLastSync,
  isNetworkFailure,
  isOfflineNotice,
  isQuietOfflineAction,
  offlineBanner,
  offlineCopy,
  offlineEmptyCopy,
  unlockControls,
  type ConnectivitySnapshot,
} from "./offline";

/** The shapes `@ppipac/client-core`'s `ApiError` exposes. */
const networkError = { status: 0, code: "network_error" };
const timeoutError = { status: 0, code: "timeout" };
const unauthorized = { status: 401, code: "unauthorized" };
const badRequest = { status: 400, code: "bad_request" };
const serverError = { status: 503, code: "unavailable" };

function snapshot(
  state: ConnectivitySnapshot["state"],
  lastContactAt: number | null,
): ConnectivitySnapshot {
  return { state, lastContactAt };
}

describe("classifying a failed request", () => {
  it("calls a missing route or a timeout a network failure", () => {
    expect(classifyFailure(networkError)).toBe("network");
    expect(classifyFailure(timeoutError)).toBe("network");
    expect(isNetworkFailure(networkError)).toBe(true);
    expect(isNetworkFailure(timeoutError)).toBe(true);
  });

  it("treats a 401 as a server answer, never as 'no internet'", () => {
    expect(classifyFailure(unauthorized)).toBe("server");
    expect(isNetworkFailure(unauthorized)).toBe(false);
  });

  it("treats a 5xx server outage as offline/transient, not a usable answer", () => {
    expect(classifyFailure(serverError)).toBe("network");
    expect(isNetworkFailure(serverError)).toBe(true);
    expect(classifyFailure({ status: 502 })).toBe("network");
    expect(classifyFailure({ status: 500 })).toBe("network");
    expect(classifyFailure({ status: 504 })).toBe("network");
    expect(classifyFailure({ status: 0, code: "http_503" })).toBe("network");
  });

  it("keeps a 4xx request rejection as a server answer", () => {
    expect(classifyFailure(badRequest)).toBe("server");
    expect(isNetworkFailure(badRequest)).toBe(false);
  });

  it("does not turn local failures or aborts into offline", () => {
    // `ApiError(0, …)` is also a missing server address and a user abort.
    expect(classifyFailure({ status: 0, code: "not_configured" })).toBe("unknown");
    expect(classifyFailure({ status: 0, code: "aborted" })).toBe("unknown");
    expect(classifyFailure({ status: 0 })).toBe("unknown");
  });

  it("stays unknown for anything that is not an error shape", () => {
    expect(classifyFailure(null)).toBe("unknown");
    expect(classifyFailure(undefined)).toBe("unknown");
    expect(classifyFailure("boom")).toBe("unknown");
    expect(classifyFailure(new Error("A local bug"))).toBe("unknown");
    expect(isNetworkFailure(new Error("A local bug"))).toBe(false);
  });
});

describe("connectivity state", () => {
  it("goes online on any contact and timestamps it", () => {
    const next = applyOutcome(snapshot("offline", 1_000), {
      kind: "contact",
      at: 5_000,
    });
    expect(next).toEqual({ state: "online", lastContactAt: 5_000 });
  });

  it("goes offline on a network failure and keeps the last contact", () => {
    const next = applyOutcome(snapshot("online", 1_000), {
      kind: "failure",
      at: 5_000,
      error: networkError,
    });
    expect(next).toEqual({ state: "offline", lastContactAt: 1_000 });
  });

  it("does not invent a sync time that was never known", () => {
    const next = applyOutcome(snapshot("online", null), {
      kind: "failure",
      at: 5_000,
      error: timeoutError,
    });
    expect(next).toEqual({ state: "offline", lastContactAt: null });
  });

  it("leaves the state untouched on a 401", () => {
    const current = snapshot("online", 1_000);
    const next = applyOutcome(current, {
      kind: "failure",
      at: 5_000,
      error: unauthorized,
    });
    expect(next).toBe(current);
    expect(next.state).toBe("online");
  });

  it("flips offline on a 5xx server outage so sends queue and retry", () => {
    const next = applyOutcome(snapshot("online", 1_000), {
      kind: "failure",
      at: 5_000,
      error: serverError,
    });
    expect(next).toEqual({ state: "offline", lastContactAt: 1_000 });
  });

  it("keeps an offline state offline after a server error", () => {
    const current = snapshot("offline", 1_000);
    expect(
      applyOutcome(current, { kind: "failure", at: 5_000, error: serverError }),
    ).toEqual(current);
    expect(
      applyOutcome(current, { kind: "failure", at: 5_000, error: badRequest }),
    ).toBe(current);
  });

  it("comes back online after the failure stops", () => {
    const down = applyOutcome(snapshot("online", 1_000), {
      kind: "failure",
      at: 5_000,
      error: networkError,
    });
    const up = applyOutcome(down, { kind: "contact", at: 9_000 });
    expect(up).toEqual({ state: "online", lastContactAt: 9_000 });
  });
});

describe("what happens to a vault key after the server unlock attempt", () => {
  it("unlocks when the server accepted the key and there was no error", () => {
    expect(decideUnlockKey()).toBe("unlock");
    expect(decideUnlockKey(null)).toBe("unlock");
  });

  it("keeps the key pending when the request never reached the server", () => {
    expect(decideUnlockKey(networkError)).toBe("keep");
    expect(decideUnlockKey(timeoutError)).toBe("keep");
  });

  it("zeroizes the key when the server rejected it", () => {
    expect(decideUnlockKey(unauthorized)).toBe("zeroize");
    expect(decideUnlockKey({ status: 423, code: "locked" })).toBe("zeroize");
  });

  it("zeroizes on any other non-transport failure", () => {
    expect(decideUnlockKey(badRequest)).toBe("zeroize");
    expect(decideUnlockKey({ status: 0, code: "not_configured" })).toBe("zeroize");
    expect(decideUnlockKey(new Error("A local bug"))).toBe("zeroize");
    // A 5xx means the server could not answer, so the key is kept for later
    // confirmation rather than thrown away as a rejection.
    expect(decideUnlockKey(serverError)).toBe("keep");
  });
});

describe("the answer to 'does this need the network?'", () => {
  it("covers every action the brief names", () => {
    for (const action of [
      "send-message",
      "send-media",
      "vote",
      "mute",
      "delete",
      "clear",
      "react",
      "create-chat",
      "update-check",
    ] as const) {
      expect(OFFLINE_ACTIONS).toContain(action);
      expect(offlineCopy(action)).toMatch(/^You're offline\. .+ a connection\.$/);
    }
  });

  it("says one short sentence, never a paragraph", () => {
    for (const action of OFFLINE_ACTIONS) {
      const copy = offlineCopy(action);
      if (!copy) continue;
      expect(copy.length).toBeLessThanOrEqual(64);
      expect(copy.split(".").filter(Boolean)).toHaveLength(2);
    }
  });

  it("distinguishes sending text from sending media", () => {
    expect(offlineCopy("send-message")).not.toBe(offlineCopy("send-media"));
    expect(offlineCopy("send-media")).toContain("media");
  });

  it("keeps mark-read quiet and says which actions are", () => {
    expect(offlineCopy("mark-read")).toBe("");
    expect(isQuietOfflineAction("mark-read")).toBe(true);
    expect(
      OFFLINE_ACTIONS.filter((action) => isQuietOfflineAction(action)),
    ).toEqual(["mark-read"]);
  });

  it("recognises its own lines so they can be shown calmly", () => {
    expect(isOfflineNotice(offlineCopy("send-message"))).toBe(true);
    expect(isOfflineNotice(offlineCopy("vote"))).toBe(true);
    expect(isOfflineNotice("The server cannot be reached.")).toBe(false);
    expect(isOfflineNotice("")).toBe(false);
    expect(isOfflineNotice(null)).toBe(false);
  });
});

describe("an empty inbox while offline", () => {
  const copy = offlineEmptyCopy();

  it("does not claim the account has no conversations", () => {
    const text = `${copy.title} ${copy.body}`;
    expect(text).not.toMatch(/no conversations yet/i);
    expect(text).not.toMatch(/nothing here/i);
  });

  it("says that the device has no cache, not that nothing exists", () => {
    expect(copy.title).toMatch(/^Offline\./);
    expect(copy.body.toLowerCase()).toContain("cached");
    expect(copy.body.toLowerCase()).toContain("connection");
  });
});

describe("unlocking offline", () => {
  it("never disables the local unlock controls because of connectivity", () => {
    const online = unlockControls({ busy: false, bioBusy: false, offline: false });
    const offline = unlockControls({ busy: false, bioBusy: false, offline: true });
    expect(offline).toEqual({
      fieldDisabled: false,
      pinButtonDisabled: false,
      bioDisabled: false,
    });
    expect(offline).toEqual(online);
  });

  it("still disables the right controls while busy", () => {
    expect(
      unlockControls({ busy: true, bioBusy: false, offline: true }),
    ).toEqual({ fieldDisabled: true, pinButtonDisabled: false, bioDisabled: true });
    expect(
      unlockControls({ busy: false, bioBusy: true, offline: false }),
    ).toEqual({ fieldDisabled: true, pinButtonDisabled: true, bioDisabled: true });
  });

  it("keeps the unlock screen free of offline refusals and shows local-unlock copy", () => {
    const mobileRoot = decodeURIComponent(
      new URL("../", import.meta.url).pathname,
    );
    const source = readFileSync(`${mobileRoot}app/(auth)/unlock.tsx`, "utf8");
    expect(source).not.toContain('offlineCopy("unlock")');
    expect(source).not.toMatch(/getConnectivity\(\)\.state\s*===\s*["']offline["']/);
    expect(source).toContain('t("offline.unlockLocal")');
    expect(source).toContain("unlockControls");
    expect(source).not.toMatch(/disabled=\{[^}]*\boffline\b/);
  });

  it("mounts the shared offline/outbox banner on the accounts screen", () => {
    const mobileRoot = decodeURIComponent(
      new URL("../", import.meta.url).pathname,
    );
    const source = readFileSync(
      `${mobileRoot}app/(app)/accounts.tsx`,
      "utf8",
    );
    expect(source).toContain(
      'import { OfflineBanner } from "@/components/offline-banner"',
    );
    expect(source).toContain("<OfflineBanner style={styles.offlineBanner} />");
    expect(source).toContain("offlineBanner:");
  });
});

describe("the offline banner", () => {
  it("says no sync yet when the cache has no timestamp", () => {
    expect(offlineBanner(null, Date.now())).toBe("Offline · no sync yet");
  });

  it("prints the clock time for a sync from today", () => {
    const now = new Date(2026, 11, 13, 18, 4).getTime();
    const synced = new Date(2026, 11, 13, 14, 32).getTime();
    expect(offlineBanner(synced, now)).toBe("Offline · last synced 14:32");
  });

  it("adds the day when the last sync is older", () => {
    const now = new Date(2026, 11, 13, 8, 0).getTime();
    const synced = new Date(2026, 11, 12, 9, 5).getTime();
    expect(offlineBanner(synced, now)).toBe("Offline · last synced 12 Dec 09:05");
  });

  it("ignores an unusable timestamp instead of printing an invalid date", () => {
    expect(formatLastSync(Number.NaN, Date.now())).toBeNull();
    expect(offlineBanner(Number.NaN, Date.now())).toBe("Offline · no sync yet");
  });
});
