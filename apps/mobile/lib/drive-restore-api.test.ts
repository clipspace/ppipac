import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-file-system/legacy", () => ({}));
vi.mock("expo-file-system", () => ({}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-sqlite/kv-store", () => ({ default: {} }));

import { api, setApiBaseUrl, setApiToken } from "./api";

function answer(body: unknown, status = 200) {
  const fetchMock = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  // The client takes over `fetch` when it is created.
  setApiBaseUrl("http://server.test");
  setApiToken("token");
  return fetchMock;
}

afterEach(() => {
  setApiToken(null);
  vi.unstubAllGlobals();
});

const VAULT = {
  version: 1,
  mode: "encrypted",
  kdf: { algo: "argon2id", salt_b64: "", m_cost: 8, t_cost: 1, p_cost: 1 },
  wrapped_dek_b64: "a",
  verifier_b64: "b",
} as const;

describe("restore requests", () => {
  it("reads an empty status and rejects nonsense", async () => {
    answer({ restore: null });
    await expect(api.driveRestoreStatus()).resolves.toBeNull();
    answer({ ok: true });
    await expect(api.driveRestoreStatus()).rejects.toMatchObject({
      code: "invalid_response",
    });
    await expect(api.driveRestoreBackups()).rejects.toMatchObject({
      code: "invalid_response",
    });
  });

  it("sends the key and never a password or PIN", async () => {
    const fetchMock = answer({ restore: null }, 202);
    const body = {
      backup_id: "b1",
      dek_b64: "a2V5",
      vault: VAULT,
      replace_existing: true,
    };
    await api.driveRestoreStart(body);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("http://server.test/api/v1/backup/drive/restore/start");
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it("keeps the server's code when the account is not empty", async () => {
    answer(
      { error: { code: "account_not_empty", message: "", details: {} } },
      409,
    );
    await expect(api.driveRestoreAction("retry")).rejects.toMatchObject({
      code: "account_not_empty",
      status: 409,
    });
  });
});
