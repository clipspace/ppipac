import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { buildPollDirectory } from "./poll-directory";

const mobileRoot = decodeURIComponent(
  new URL("../", import.meta.url).pathname,
);

describe("poll directory lookup", () => {
  it("resolves chat, participant and message names, mirroring web", () => {
    const lookup = buildPollDirectory({
      chat: { remote_id: "420777111222@s.whatsapp.net", title: "Anna" },
      participants: [
        { id: "p1", name: "Bea" },
        { id: "p2", name: "  ", phone_number: "+420 777 333 444" },
      ],
      messages: [{ sender_id: "p3", sender_name: "Cy" }],
    });
    expect(lookup.nameFor("420777111222@s.whatsapp.net")).toBe("Anna");
    expect(lookup.nameFor("p1")).toBe("Bea");
    expect(lookup.nameFor("p2")).toBe("+420 777 333 444");
    expect(lookup.nameFor("p3")).toBe("Cy");
    expect(lookup.nameFor("missing")).toBeNull();
    expect(lookup.nameFor("  ")).toBeNull();
  });

  it("lets saved contact names win over raw chat/participant names", () => {
    const lookup = buildPollDirectory({
      chat: { remote_id: "123@s.whatsapp.net", title: "Old Push Name" },
      participants: [{ id: "123@s.whatsapp.net", name: "Old Push Name" }],
      directory: {
        nameFor: (id) =>
          id === "123@s.whatsapp.net" ? "Saved Contact" : null,
      },
    });
    expect(lookup.nameFor("123@s.whatsapp.net")).toBe("Saved Contact");
  });

  it("rejects placeholders and falls back to mention-token sender names", () => {
    const lookup = buildPollDirectory({
      chat: { remote_id: "123@s.whatsapp.net", title: "Unknown member" },
      participants: [{ id: "p1", name: "+420∙∙∙∙∙∙∙66" }],
      senderNames: new Map([["987654321", "Dee"]]),
    });
    expect(lookup.nameFor("123@s.whatsapp.net")).toBeNull();
    expect(lookup.nameFor("p1")).toBeNull();
    expect(lookup.nameFor("987654321@lid")).toBe("Dee");
  });
});

describe("poll directory wiring", () => {
  it("passes the chat directory through MessageRow into PollCard", () => {
    const chat = readFileSync(
      `${mobileRoot}app/(app)/chat/[id].tsx`,
      "utf8",
    );
    const row = readFileSync(
      `${mobileRoot}components/message-row.tsx`,
      "utf8",
    );
    expect(chat).toContain("buildPollDirectory(");
    expect(chat).toContain("directory={pollDirectory}");
    expect(row).toContain("directory?: PollNameLookup | null");
    expect(row).toContain("directory={directory}");
  });
});
