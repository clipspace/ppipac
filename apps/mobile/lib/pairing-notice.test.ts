import { describe, expect, it } from "vitest";

import {
  PAIRING_NOTICE_ID,
  PAIRING_NOTICE_TITLE,
  dismissPairingNotice,
  pairingCodeLine,
  pairingNoticeCode,
  pairingNoticeContent,
  pairingNoticeEffect,
  pairingPlatform,
  pairingSteps,
  pairingStepsBody,
  shouldPostPairingNotice,
  type PairingNoticeState,
} from "./pairing-notice";

const CODE = "3RJ4DNTY";

function state(overrides: Partial<PairingNoticeState> = {}): PairingNoticeState {
  return {
    code: CODE,
    platform: "android",
    permission: "granted",
    connected: false,
    shownCode: null,
    ...overrides,
  };
}

describe("pairingPlatform", () => {
  it("maps the two native platforms and treats everything else as web", () => {
    expect(pairingPlatform("android")).toBe("android");
    expect(pairingPlatform("ios")).toBe("ios");
    expect(pairingPlatform("web")).toBe("web");
    expect(pairingPlatform("windows")).toBe("web");
  });
});

describe("pairingSteps", () => {
  it("points Android at the three-dot menu", () => {
    const steps = pairingSteps("android");
    expect(steps).toHaveLength(5);
    expect(steps[1]).toContain("⋮");
    expect(steps[1]).toContain("Linked devices");
    expect(steps[3]).toBe("Tap Link with phone number instead");
  });

  it("points iOS at the Settings tab", () => {
    const steps = pairingSteps("ios");
    expect(steps[1]).toBe("Tap Settings, then Linked devices");
    expect(steps.join(" ")).not.toContain("⋮");
  });

  it("sends the web build to the phone that holds the number", () => {
    expect(pairingSteps("web")[0]).toBe(
      "Open WhatsApp on the phone with this number",
    );
  });

  it("numbers the body from one and keeps one step per line", () => {
    const body = pairingStepsBody("android");
    const lines = body.split("\n");
    expect(lines).toHaveLength(5);
    expect(lines[0]).toBe("1. Open WhatsApp");
    expect(lines[4]).toBe("5. Type the code above");
  });
});

describe("pairingNoticeContent", () => {
  it("puts the code first so the collapsed heads-up already shows it", () => {
    const content = pairingNoticeContent({ code: CODE, platform: "android" });
    expect(content).not.toBeNull();
    if (!content) return;
    expect(content.title).toBe("Finish connecting WhatsApp");
    expect(content.codeLine).toBe("Your code: 3RJ4-DNTY");
    expect(content.body.startsWith("Your code: 3RJ4-DNTY")).toBe(true);
    expect(content.body.split("\n")[0]).toBe("Your code: 3RJ4-DNTY");
  });

  it("keeps the code out of the title, which Android truncates", () => {
    const content = pairingNoticeContent({ code: CODE, platform: "android" });
    expect(content?.title).toBe(PAIRING_NOTICE_TITLE);
    expect(content?.title).not.toContain("3RJ4");
  });

  it("uses one stable id so a refresh replaces instead of stacking", () => {
    const first = pairingNoticeContent({ code: "AAAAAAAA", platform: "android" });
    const second = pairingNoticeContent({ code: "BBBBBBBB", platform: "android" });
    expect(first?.id).toBe(PAIRING_NOTICE_ID);
    expect(second?.id).toBe(PAIRING_NOTICE_ID);
  });

  it("shows the dash shape WhatsApp's own screen uses", () => {
    expect(pairingCodeLine("3RJ4DNTY")).toBe("Your code: 3RJ4-DNTY");
    expect(pairingCodeLine(" 3rj4dnty ")).toBe("Your code: 3RJ4-DNTY");
  });

  it("refuses to post half a code", () => {
    expect(pairingNoticeContent({ code: "3RJ4", platform: "android" })).toBeNull();
    expect(pairingNoticeContent({ code: "", platform: "ios" })).toBeNull();
  });
});

describe("shouldPostPairingNotice", () => {
  it("posts when a code is live and permission was granted earlier", () => {
    expect(shouldPostPairingNotice(state())).toBe(true);
  });

  it("never posts without a code", () => {
    expect(shouldPostPairingNotice(state({ code: null }))).toBe(false);
    expect(shouldPostPairingNotice(state({ code: "  " }))).toBe(false);
  });

  it("never posts once the account is connected", () => {
    expect(shouldPostPairingNotice(state({ connected: true }))).toBe(false);
  });

  it("degrades silently when the permission is missing", () => {
    expect(shouldPostPairingNotice(state({ permission: "denied" }))).toBe(false);
    expect(shouldPostPairingNotice(state({ permission: "undetermined" }))).toBe(
      false,
    );
  });

  it("has no system notification to post on web", () => {
    expect(shouldPostPairingNotice(state({ platform: "web" }))).toBe(false);
  });
});

describe("pairingNoticeEffect", () => {
  it("posts the first code", () => {
    const effect = pairingNoticeEffect(state());
    expect(effect.kind).toBe("post");
    if (effect.kind !== "post") return;
    expect(effect.content.code).toBe(CODE);
  });

  it("does nothing while the shade already holds this code", () => {
    expect(pairingNoticeEffect(state({ shownCode: CODE })).kind).toBe("none");
  });

  it("posts again when the code refreshed, replacing the same slot", () => {
    const first = pairingNoticeEffect(state());
    if (first.kind !== "post") throw new Error("expected a post");
    expect(first.content.id).toBe(PAIRING_NOTICE_ID);

    // Refresh one: a new code replaces the posted one.
    const second = pairingNoticeEffect(
      state({ code: "AAAA2222", shownCode: first.content.code }),
    );
    if (second.kind !== "post") throw new Error("expected a post");
    expect(second.content.id).toBe(first.content.id);
    expect(second.content.codeLine).toBe("Your code: AAAA-2222");

    // Refresh two: same slot again, no stack.
    const third = pairingNoticeEffect(
      state({ code: "BBBB3333", shownCode: second.content.code }),
    );
    if (third.kind !== "post") throw new Error("expected a post");
    expect(third.content.id).toBe(first.content.id);

    // The same code twice in a row is not re-posted.
    expect(
      pairingNoticeEffect(state({ code: "BBBB3333", shownCode: "BBBB3333" })).kind,
    ).toBe("none");
  });

  it("dismisses when the link succeeds", () => {
    expect(
      pairingNoticeEffect(state({ connected: true, shownCode: CODE })).kind,
    ).toBe("dismiss");
  });

  it("does not dismiss anything on a fresh screen", () => {
    expect(pairingNoticeEffect(state({ connected: true })).kind).toBe("none");
  });

  it("dismisses a dead code instead of showing it as usable", () => {
    expect(pairingNoticeEffect(state({ code: null, shownCode: CODE })).kind).toBe(
      "dismiss",
    );
  });

  it("drops a notice when the permission disappears mid-flow", () => {
    expect(
      pairingNoticeEffect(
        state({ permission: "denied", shownCode: CODE }),
      ).kind,
    ).toBe("dismiss");
    // …and posts nothing when there was nothing posted.
    expect(
      pairingNoticeEffect(state({ permission: "denied" })).kind,
    ).toBe("none");
  });

  it("keeps the on-screen flow working on web", () => {
    expect(pairingNoticeEffect(state({ platform: "web" })).kind).toBe("none");
  });
});

describe("pairingNoticeCode", () => {
  it("follows the live code", () => {
    expect(
      pairingNoticeCode({ liveCode: CODE, requesting: false, shownCode: null }),
    ).toBe(CODE);
  });

  it("keeps the posted code while a refresh is in flight, so it cannot blink", () => {
    expect(
      pairingNoticeCode({ liveCode: null, requesting: true, shownCode: CODE }),
    ).toBe(CODE);
  });

  it("drops the code when the attempt ends without a request", () => {
    expect(
      pairingNoticeCode({ liveCode: null, requesting: false, shownCode: CODE }),
    ).toBeNull();
    expect(
      pairingNoticeCode({ liveCode: null, requesting: true, shownCode: null }),
    ).toBeNull();
  });
});

describe("dismissPairingNotice", () => {
  it("resolves without a notification module (tests, web)", async () => {
    await expect(dismissPairingNotice()).resolves.toBeUndefined();
  });
});
