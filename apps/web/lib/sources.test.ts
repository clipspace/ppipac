import { describe, expect, it } from "vitest";

import { isSourceId, chatSourceId, type SourceDefinition } from "@/lib/beta";
import { CAPABILITY_KEYS, FALLBACK_CAPABILITIES } from "@/lib/capabilities";
import {
  FALLBACK_SOURCES,
  fallbackSource,
  mergeSourceDefinitions,
  sourceOrder,
} from "@/lib/sources";

function source(id: SourceDefinition["id"]): SourceDefinition {
  return {
    id,
    label: "Discord",
    description: "",
    docs_url: null,
    credentials: [],
    capabilities: FALLBACK_CAPABILITIES[id],
  };
}

describe("SMS fallback source metadata", () => {
  it("is a known source id with text-only capabilities and no credentials", () => {
    expect(isSourceId("sms")).toBe(true);
    expect(chatSourceId({ source: "sms" } as never)).toBe("sms");

    const sms = fallbackSource("sms");
    expect(sms.id).toBe("sms");
    expect(sms.label).toBe("SMS");
    expect(sms.credentials).toEqual([]);
    expect(sms.docs_url).toBeNull();
    expect(sms.capabilities.text).toBe(true);
    for (const key of CAPABILITY_KEYS) {
      if (key === "text") continue;
      expect(sms.capabilities[key]).toBe(false);
    }
    expect(sourceOrder("sms")).toBe(
      FALLBACK_SOURCES.findIndex((entry) => entry.id === "sms"),
    );
    expect(sourceOrder("sms")).toBeLessThan(sourceOrder("local"));
  });

  it("stays visible when a live server omits SMS from /sources", () => {
    const merged = mergeSourceDefinitions([source("whatsapp"), source("discord")]);
    expect(merged.map((entry) => entry.id)).toEqual(["whatsapp", "discord", "sms"]);
    expect(merged.find((entry) => entry.id === "sms")?.label).toBe("SMS");
    expect(merged.find((entry) => entry.id === "sms")?.credentials).toEqual([]);
  });

  it("uses server metadata for SMS when the server does publish it", () => {
    const merged = mergeSourceDefinitions([
      {
        ...source("sms"),
        label: "Phone SMS",
        capabilities: { text: true, local_polls: false },
      },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe("sms");
    expect(merged[0]?.label).toBe("Phone SMS");
    expect(merged[0]?.capabilities.text).toBe(true);
    expect(merged[0]?.capabilities.local_polls).toBe(false);
  });

  it("keeps the full fallback catalog when no server list is available", () => {
    expect(mergeSourceDefinitions(null)).toBe(FALLBACK_SOURCES);
    expect(FALLBACK_SOURCES.some((entry) => entry.id === "sms")).toBe(true);
    expect(FALLBACK_SOURCES.some((entry) => entry.id === "snapchat")).toBe(true);
  });
});

describe("Snapchat fallback source metadata", () => {
  it("is a known source with the contract label and browser-login fields", () => {
    expect(isSourceId("snapchat")).toBe(true);
    expect(chatSourceId({ source: "snapchat" } as never)).toBe("snapchat");

    const snapchat = fallbackSource("snapchat");
    expect(snapchat.id).toBe("snapchat");
    expect(snapchat.label).toBe("Snapchat");
    expect(snapchat.description).toMatch(/Snapchat Web/i);
    expect(snapchat.docs_url).toContain("#snapchat");
    expect(snapchat.credentials.map((field) => field.name)).toEqual([
      "cookies",
      "user_agent",
      "storage_state",
    ]);
    expect(snapchat.credentials.every((field) => field.when === "user")).toBe(true);
    expect(snapchat.credentials.every((field) => field.required === false)).toBe(true);
    expect(snapchat.capabilities).toEqual(FALLBACK_CAPABILITIES.snapchat);
    expect(sourceOrder("snapchat")).toBeLessThan(sourceOrder("sms"));
    expect(sourceOrder("snapchat")).toBeLessThan(sourceOrder("local"));
  });

  it("keeps fallback fields when a server publishes an empty Snapchat field list", () => {
    const merged = mergeSourceDefinitions([{ ...source("snapchat"), label: "Snapchat" }]);
    const snapchat = merged.find((entry) => entry.id === "snapchat");
    expect(snapchat?.credentials.length).toBe(3);
  });

  it("normalizes server Snapchat metadata and credentials", () => {
    const merged = mergeSourceDefinitions([
      {
        ...source("snapchat"),
        label: "Snapchat",
        capabilities: { text: true, media: true, replies: true, reactions: false },
        credentials: [
          { name: "cookies", label: "Snapchat cookies", type: "password", required: false, secret: true, when: "user" },
          { name: "user_agent", label: "Browser user agent", type: "text", required: false, when: "user" },
          { name: "storage_state", label: "Browser storage state", type: "password", required: false, secret: true, when: "user" },
        ],
      },
    ]);
    const snapchat = merged.find((entry) => entry.id === "snapchat");
    expect(snapchat?.label).toBe("Snapchat");
    expect(snapchat?.capabilities.media).toBe(true);
    expect(snapchat?.capabilities.reactions).toBe(false);
    expect(snapchat?.credentials.map((field) => field.name)).toEqual([
      "cookies",
      "user_agent",
      "storage_state",
    ]);
  });
});
