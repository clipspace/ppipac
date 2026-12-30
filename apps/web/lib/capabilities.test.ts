import { describe, expect, it } from "vitest";

import type { BridgeAccount, SourceDefinition } from "@/lib/beta";
import {
  CAPABILITY_KEYS,
  FALLBACK_CAPABILITIES,
  LOCAL_CAPABILITIES,
  SOURCE_LABELS,
  LOCAL_DIRECT_CAPABILITIES,
  canCreatePollInChat,
  capabilityLimitations,
  capabilityNotice,
  isExperimentalSource,
  pollCreationReadOnly,
  pollKindCopy,
  resolveCapabilities,
  resolveChatCapabilities,
  sourceBrandName,
  sourceMonogram,
  supports,
  supportsNativePollVoting,
  supportsPolls,
} from "@/lib/capabilities";

function account(overrides: Partial<BridgeAccount> = {}): BridgeAccount {
  return {
    id: "acc-1",
    source: "discord",
    display_name: "Discord",
    remote_account_id: null,
    status: "connected",
    last_error: null,
    capabilities: FALLBACK_CAPABILITIES.discord,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("source capability fallback", () => {
  it("enables threads only on Discord, Slack, and Matrix", () => {
    expect(FALLBACK_CAPABILITIES.whatsapp.threads).toBe(false);
    expect(FALLBACK_CAPABILITIES.telegram.threads).toBe(false);
    expect(FALLBACK_CAPABILITIES.discord.threads).toBe(true);
    expect(FALLBACK_CAPABILITIES.slack.threads).toBe(true);
    expect(FALLBACK_CAPABILITIES.matrix.threads).toBe(true);
    expect(FALLBACK_CAPABILITIES.instagram.threads).toBe(false);
    expect(FALLBACK_CAPABILITIES.facebook.threads).toBe(false);
  });

  it("keeps Slack native polls off but local polls on", () => {
    expect(FALLBACK_CAPABILITIES.slack.native_polls).toBe(false);
    expect(FALLBACK_CAPABILITIES.slack.local_polls).toBe(true);
    expect(supportsPolls(FALLBACK_CAPABILITIES.slack)).toBe(true);
  });

  it("hides edits on Meta sources", () => {
    expect(FALLBACK_CAPABILITIES.instagram.edits).toBe(false);
    expect(FALLBACK_CAPABILITIES.facebook.edits).toBe(false);
    expect(supports(FALLBACK_CAPABILITIES.instagram, "edits")).toBe(false);
    expect(supports(FALLBACK_CAPABILITIES.whatsapp, "edits")).toBe(true);
  });

  it("offers pin only on WhatsApp", () => {
    expect(supports(FALLBACK_CAPABILITIES.whatsapp, "pin")).toBe(true);
    for (const source of [
      "telegram",
      "discord",
      "slack",
      "matrix",
      "instagram",
      "facebook",
      "snapchat",
      "sms",
    ] as const) {
      expect(supports(FALLBACK_CAPABILITIES[source], "pin"), source).toBe(false);
    }
  });

  it("keeps SMS text-only with no polls or other optional actions", () => {
    const sms = FALLBACK_CAPABILITIES.sms;
    expect(sms.text).toBe(true);
    for (const key of CAPABILITY_KEYS) {
      if (key === "text") continue;
      expect(supports(sms, key)).toBe(false);
    }
    expect(supportsPolls(sms)).toBe(false);
    expect(resolveChatCapabilities("sms")).toEqual(sms);
    expect(capabilityNotice(sms, "sms")).toContain("text only");
    expect(capabilityNotice(sms, "sms")).not.toContain("Threads");
  });

  it("gives Snapchat text, media and replies only", () => {
    const snapchat = FALLBACK_CAPABILITIES.snapchat;
    expect(snapchat.text).toBe(true);
    expect(snapchat.media).toBe(true);
    expect(snapchat.replies).toBe(true);
    for (const key of CAPABILITY_KEYS) {
      if (key === "text" || key === "media" || key === "replies") continue;
      expect(supports(snapchat, key), key).toBe(false);
    }
    expect(snapchat.native_poll_create).toBe(false);
    expect(supportsPolls(snapchat)).toBe(false);
    expect(resolveChatCapabilities("snapchat")).toEqual(snapchat);
    expect(capabilityNotice(snapchat, "snapchat")).toContain("text, media and replies");
    expect(capabilityNotice(snapchat, "snapchat")).not.toContain("Threads");
    expect(supportsNativePollVoting("snapchat")).toBe(false);
  });
});

describe("resolveCapabilities", () => {
  it("lets the account override the source matrix", () => {
    const resolved = resolveCapabilities(
      "discord",
      account({ capabilities: { native_polls: false, local_polls: true } }),
    );
    expect(resolved.native_polls).toBe(false);
    expect(resolved.local_polls).toBe(true);
    expect(resolved.threads).toBe(true);
  });

  it("uses source metadata before the fallback matrix", () => {
    const definition: SourceDefinition = {
      id: "matrix",
      label: "Matrix",
      description: "",
      docs_url: null,
      credentials: [],
      capabilities: { stickers: false },
    };
    const resolved = resolveCapabilities("matrix", null, definition);
    expect(resolved.stickers).toBe(false);
    expect(resolved.threads).toBe(true);
  });

  it("ignores non-boolean override values", () => {
    const resolved = resolveCapabilities("telegram", {
      ...account({ source: "telegram" }),
      capabilities: { reactions: undefined, threads: true },
    });
    expect(resolved.reactions).toBe(true);
    expect(resolved.threads).toBe(true);
  });
});

describe("resolveChatCapabilities", () => {
  it("keeps server-local rooms text-only even with bridge metadata nearby", () => {
    const resolved = resolveChatCapabilities(
      "local",
      account({ source: "whatsapp" }),
      {
        id: "whatsapp",
        label: "WhatsApp",
        description: "",
        docs_url: null,
        credentials: [],
        capabilities: FALLBACK_CAPABILITIES.whatsapp,
      },
    );
    expect(resolved).toEqual(LOCAL_CAPABILITIES);
    expect(supports(resolved, "text")).toBe(true);
    expect(supports(resolved, "media")).toBe(false);
    expect(supports(resolved, "attachments")).toBe(false);
    expect(supports(resolved, "local_polls")).toBe(false);
    expect(supports(resolved, "reactions")).toBe(false);
    expect(supportsPolls(resolved)).toBe(false);
  });

  it("uses bridge capabilities for network chats", () => {
    const resolved = resolveChatCapabilities("discord", account());
    expect(resolved.threads).toBe(true);
    expect(resolved.media).toBe(true);
  });

  it("describes the local text-only limit instead of a thread notice", () => {
    const notice = capabilityNotice(LOCAL_CAPABILITIES, "local");
    expect(notice).toContain("copy text only");
    expect(notice).not.toContain("Threads");
  });

  it("enables typing, photos and mentions for a 1:1 local room", () => {
    expect(LOCAL_CAPABILITIES.typing).toBe(false);
    expect(LOCAL_CAPABILITIES.media).toBe(false);
    expect(LOCAL_CAPABILITIES.attachments).toBe(false);
    expect(LOCAL_CAPABILITIES.mentions).toBe(false);
    expect(LOCAL_DIRECT_CAPABILITIES.text).toBe(true);
    expect(LOCAL_DIRECT_CAPABILITIES.typing).toBe(true);
    expect(LOCAL_DIRECT_CAPABILITIES.media).toBe(true);
    expect(LOCAL_DIRECT_CAPABILITIES.attachments).toBe(true);
    expect(LOCAL_DIRECT_CAPABILITIES.reactions).toBe(true);
    expect(LOCAL_DIRECT_CAPABILITIES.mentions).toBe(true);
    expect(LOCAL_DIRECT_CAPABILITIES.local_polls).toBe(false);
  });

  it("describes copied photos for a 1:1 local room instead of text-only", () => {
    const notice = capabilityNotice(LOCAL_DIRECT_CAPABILITIES, "local");
    expect(notice).toContain("Photos are copied to the other account's vault.");
    expect(notice).not.toContain("copy text only");
    expect(notice).not.toContain("Threads");
  });
});

describe("capability copy", () => {
  it("lists unavailable actions without listing text", () => {
    const limitations = capabilityLimitations(FALLBACK_CAPABILITIES.slack);
    expect(limitations).toContain("Native polls");
    expect(limitations).toContain("Stickers");
    expect(limitations).not.toContain("Text");
  });

  it("describes native and local poll behaviour honestly", () => {
    const native = pollKindCopy(FALLBACK_CAPABILITIES.discord, "discord");
    expect(native.native).toBe(true);
    expect(native.detail).toMatch(/lives on Discord/i);
    expect(native.detail).not.toMatch(/cannot vote/i);

    const local = pollKindCopy(FALLBACK_CAPABILITIES.instagram, "instagram");
    expect(local.native).toBe(false);
    expect(local.detail).toMatch(/no poll API/i);
  });
});

describe("poll voting capability", () => {
  it("only lets WhatsApp cast a native ballot as the account", () => {
    expect(supportsNativePollVoting("whatsapp")).toBe(true);
    expect(supportsNativePollVoting("telegram")).toBe(false);
    expect(supportsNativePollVoting("discord")).toBe(false);
    expect(supportsNativePollVoting("slack")).toBe(false);
    expect(supportsNativePollVoting("matrix")).toBe(false);
    expect(supportsNativePollVoting("instagram")).toBe(false);
    expect(supportsNativePollVoting("facebook")).toBe(false);
    expect(supportsNativePollVoting("sms")).toBe(false);
    expect(supportsNativePollVoting("local")).toBe(false);
    expect(supportsNativePollVoting(null)).toBe(false);
    const ig = { ...FALLBACK_CAPABILITIES.instagram, native_polls: true };
    expect(supportsNativePollVoting("instagram", ig, true)).toBe(true);
    expect(supportsNativePollVoting("instagram", ig, false)).toBe(false);
  });
});

describe("poll creation capability", () => {
  it("honours native_poll_create and the chat.native_polls flag", () => {
    const whatsapp = FALLBACK_CAPABILITIES.whatsapp;
    expect(canCreatePollInChat(whatsapp, true, "whatsapp")).toBe(true);
    expect(
      canCreatePollInChat(
        { ...whatsapp, native_poll_create: false, local_polls: false },
        true,
        "whatsapp",
      ),
    ).toBe(false);
    const ig = {
      ...FALLBACK_CAPABILITIES.instagram,
      native_polls: true,
      native_poll_create: false,
      local_polls: false,
    };
    expect(canCreatePollInChat(ig, true, "instagram")).toBe(false);
    expect(pollCreationReadOnly(ig)).toBe(true);
    expect(
      canCreatePollInChat({ ...whatsapp, local_polls: true }, false, "whatsapp"),
    ).toBe(true);
  });
});

describe("source brand badges", () => {
  it("maps every network to a real brand mark and keeps SMS/local monograms", () => {
    for (const source of [
      "whatsapp",
      "telegram",
      "discord",
      "slack",
      "matrix",
      "instagram",
      "facebook",
      "snapchat",
    ] as const) {
      expect(sourceBrandName(source)).toBe(source);
    }
    expect(sourceBrandName("sms")).toBeNull();
    expect(sourceBrandName("local")).toBeNull();
    expect(sourceMonogram("snapchat")).toBe("SC");
    expect(sourceMonogram("sms")).toBe("SMS");
    expect(sourceMonogram("local")).toBe("PP");
  });
});

describe("local direct capabilities", () => {
  it("resolves the 1:1 room mirror set when the chat kind is direct", () => {
    expect(
      resolveChatCapabilities("local", account({ source: "whatsapp" }), null, "direct"),
    ).toEqual(LOCAL_DIRECT_CAPABILITIES);
    expect(resolveChatCapabilities("local", null, null, "group")).toEqual(
      LOCAL_CAPABILITIES,
    );
  });
});

describe("experimental networks", () => {
  it("marks everything except WhatsApp, Instagram and local rooms", () => {
    const stable = (Object.keys(SOURCE_LABELS) as (keyof typeof SOURCE_LABELS)[]).filter(
      (source) => !isExperimentalSource(source),
    );
    expect(stable.sort()).toEqual(["instagram", "local", "whatsapp"]);
  });
});
