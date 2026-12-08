//Co-created by ai DeepSeek V4.1 Flash 1017
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { describe, expect, it } from "vitest";

// `patches/baileys+*.patch` fixes four upstream bugs that make "Link with
// phone number" fail with "Couldn't link device". The patches live in
// node_modules, so this test fails loudly if they are not applied (a fresh
// clone that skipped `npm install`, a version bump that dropped them, …).
const require = createRequire(import.meta.url);
const packageRoot = path.resolve(
  path.dirname(require.resolve("baileys")),
  "..",
);

function read(relative: string): string {
  return readFileSync(path.join(packageRoot, relative), "utf8");
}

describe("baileys pairing patch", () => {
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
    const request = socket.slice(
      socket.indexOf("const requestPairingCode = async"),
    );
    expect(request.slice(0, 2500)).toContain("await query({");
  });
});
