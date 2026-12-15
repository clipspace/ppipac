import { describe, expect, it } from "vitest";

import {
  shouldNotifyUpdate,
  updateNoticeBody,
  updateNoticeId,
} from "./update-notice";

describe("update notices", () => {
  it("notifies once per update id", () => {
    expect(
      shouldNotifyUpdate({ autoUpdate: true, id: "apk:37", lastNotified: null }),
    ).toBe(true);
    expect(
      shouldNotifyUpdate({
        autoUpdate: true,
        id: "apk:37",
        lastNotified: "apk:37",
      }),
    ).toBe(false);
    // A newer release is a new id, so it is announced again.
    expect(
      shouldNotifyUpdate({
        autoUpdate: true,
        id: "apk:38",
        lastNotified: "apk:37",
      }),
    ).toBe(true);
  });

  it("stays quiet when automatic updates are off", () => {
    expect(
      shouldNotifyUpdate({
        autoUpdate: false,
        id: "apk:37",
        lastNotified: null,
      }),
    ).toBe(false);
  });

  it("ignores an update with no id", () => {
    expect(
      shouldNotifyUpdate({ autoUpdate: true, id: null, lastNotified: null }),
    ).toBe(false);
    expect(
      shouldNotifyUpdate({ autoUpdate: true, id: "  ", lastNotified: null }),
    ).toBe(false);
  });

  it("keeps the body to one short line", () => {
    expect(updateNoticeBody("available")).toBe("Update available");
    expect(updateNoticeBody("ready")).toBe("Update ready to install");
  });

  it("namespaces ids by source", () => {
    expect(updateNoticeId("apk", 37)).toBe("apk:37");
    expect(updateNoticeId("js", "abc")).toBe("js:abc");
    expect(updateNoticeId("js", null)).toBeNull();
    expect(updateNoticeId("apk", " ")).toBeNull();
  });
});
