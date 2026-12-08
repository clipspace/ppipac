import { describe, expect, it } from "vitest";
import type { AuthenticationCreds } from "baileys";

import { clearUnregisteredIdentity } from "../src/whatsapp/baileys.js";

function creds(overrides: Partial<AuthenticationCreds>): AuthenticationCreds {
  return {
    registered: false,
    ...overrides,
  } as AuthenticationCreds;
}

describe("clearUnregisteredIdentity", () => {
  it("drops the identity a failed pairing left behind", () => {
    const state = creds({
      registered: false,
      me: { id: "420792266256@s.whatsapp.net", name: "~" },
      pairingCode: "ABCD1234",
    });
    expect(clearUnregisteredIdentity(state)).toBe(true);
    expect(state.me).toBeUndefined();
    expect(state.pairingCode).toBeUndefined();
  });

  it("keeps a device paired by the 8-character code", () => {
    const state = creds({
      registered: true,
      me: { id: "420792266256@s.whatsapp.net", name: "ppipac" },
      pairingCode: "ABCD1234",
    });
    expect(clearUnregisteredIdentity(state)).toBe(false);
    expect(state.me?.id).toBe("420792266256@s.whatsapp.net");
  });

  it("keeps a device paired by QR, which never sets `registered`", () => {
    const state = creds({
      registered: false,
      me: { id: "420792266256@s.whatsapp.net", name: "ppipac" },
      account: {} as AuthenticationCreds["account"],
    });
    expect(clearUnregisteredIdentity(state)).toBe(false);
    expect(state.me?.id).toBe("420792266256@s.whatsapp.net");
  });

  it("is a no-op on clean unregistered creds", () => {
    expect(clearUnregisteredIdentity(creds({}))).toBe(false);
  });
});
