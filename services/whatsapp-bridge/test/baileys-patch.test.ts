import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// Guards the Baileys behaviours ppipac depends on. These used to be local
// patch-package hunks (`patches/baileys+7.1.1.patch`) but are upstream as of
// 7.2.3, so the test now fails loudly if a dependency change drops them again.
// Baileys is read from node_modules because these are its internals, not ours.
const require = createRequire(import.meta.url);
const packageRoot = path.resolve(
  path.dirname(require.resolve("baileys")),
  "..",
);

function read(relative: string): string {
  return readFileSync(path.join(packageRoot, relative), "utf8");
}

describe("baileys behaviours ppipac relies on", () => {
  it("sends a NUL byte as link_code_pairing_nonce", () => {
    const socket = read("lib/Socket/socket.js");
    const nonce = socket.slice(socket.indexOf("tag: 'link_code_pairing_nonce'"));
    expect(nonce.slice(0, 400)).toContain("Buffer.alloc(1)");
  });

  it("ignores link_code_companion_reg notifications without pairing data", () => {
    const recv = read("lib/Socket/messages-recv.js");
    expect(recv).toContain("stage !== 'primary_hello'");
  });

  it("waits for WhatsApp to accept the pairing request", () => {
    const socket = read("lib/Socket/socket.js");
    const hello = socket.slice(socket.indexOf("const sendCompanionHello = async"));
    expect(hello.slice(0, 600)).toContain("return query({");
  });

  it("keeps the service-local Android pairing patch applied", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const patchFile = path.join(here, "../patches/baileys+7.2.3.patch");
    const applyScript = path.join(here, "../scripts/apply-baileys-patch.mjs");
    expect(existsSync(patchFile)).toBe(true);
    expect(existsSync(applyScript)).toBe(true);
    const utils = read("lib/Utils/companion-reg-client-utils.js");
    const androidBranch = utils.slice(
      utils.indexOf("if (browserName.toLowerCase().includes('android'))"),
    );
    expect(androidBranch.slice(0, 300)).toContain(
      "id: CompanionWebClientType.CHROME.toString()",
    );
    expect(androidBranch.slice(0, 300)).toContain(
      "display: `${browserName} (${os})`",
    );
  });

  it("tags view-once media with its real media type", () => {
    const send = read("lib/Socket/messages-send.js");
    // getEncMediaType must unwrap the view-once container before picking the
    // <enc mediatype>; deriving it from the wrapper made WhatsApp drop the
    // stanza silently (no ack, no echo).
    const encMediaType = send.slice(send.indexOf("const getEncMediaType ="));
    expect(encMediaType.slice(0, 2000)).toContain("message.viewOnceMessage ||");
    // The stanza also carries view_once, like WA Web.
    expect(send).toContain("attrs: { view_once: 'true' }");
  });
});
