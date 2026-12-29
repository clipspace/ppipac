import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  platform: { OS: "android" as string },
  reportNetworkContact: vi.fn(),
  reportNetworkFailure: vi.fn(),
}));

vi.mock("react-native", () => ({ Platform: mocks.platform }));
vi.mock("expo-application", () => ({
  applicationId: "dev.ppipac.mobile",
  nativeBuildVersion: "1",
  nativeApplicationVersion: "0.7.0",
}));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { version: "0.7.0" } },
}));
vi.mock("expo-file-system", () => ({
  File: class {
    async digest(): Promise<string | null> {
      return null;
    }
  },
}));
vi.mock("expo-file-system/legacy", () => ({
  cacheDirectory: "/tmp/",
  getInfoAsync: vi.fn(),
  makeDirectoryAsync: vi.fn(),
  createDownloadResumable: vi.fn(),
  deleteAsync: vi.fn(),
}));
vi.mock("./api", () => ({
  reportNetworkContact: mocks.reportNetworkContact,
  reportNetworkFailure: mocks.reportNetworkFailure,
}));
vi.mock("./kv", () => ({
  kv: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
  },
}));
vi.mock("./update-installer", () => ({
  installPermission: () => "granted",
  openInstaller: vi.fn(),
}));
vi.mock("./update-network-state", () => ({
  refreshUpdateNetwork: vi.fn(async () => "wifi"),
  subscribeUpdateNetwork: vi.fn(() => () => {}),
}));

import { checkForMobileUpdate, latestApkRelease } from "./app-update";

const STAMP = 1_700_000_000_000;

const manifest = {
  version: "0.7.1",
  versionCode: 71,
  apk_url: "https://ppipac.example/downloads/app.apk",
  sha256: "abc",
  notes: "Fixed update check",
  required: false,
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function fetchCalls(mock: ReturnType<typeof vi.fn>): Array<[string, RequestInit]> {
  return mock.mock.calls as unknown as Array<[string, RequestInit]>;
}

beforeEach(() => {
  mocks.platform.OS = "android";
  mocks.reportNetworkContact.mockReset();
  mocks.reportNetworkFailure.mockReset();
  vi.spyOn(Date, "now").mockReturnValue(STAMP);
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("latestApkRelease manifest fetch", () => {
  it("cache-busts the manifest URL and asks intermediaries not to reuse a cached copy", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(manifest));
    vi.stubGlobal("fetch", fetchMock);

    const release = await latestApkRelease("https://ppipac.example/");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchCalls(fetchMock)[0]!;
    expect(url).toBe(
      "https://ppipac.example/downloads/latest.json?t=1700000000000",
    );
    expect(init.headers).toEqual({
      accept: "application/json",
      "cache-control": "no-cache",
    });
    expect(init.cache).toBe("no-store");
    expect(release).toEqual({
      version: "0.7.1",
      versionCode: 71,
      apk_url: "https://ppipac.example/downloads/app.apk",
      sha256: "abc",
      notes: "Fixed update check",
      required: false,
    });
    expect(mocks.reportNetworkContact).toHaveBeenCalledTimes(1);
  });

  it("gives every check a unique URL so no cached response can be reused", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(manifest));
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(Date.now).mockReturnValueOnce(1_000).mockReturnValueOnce(2_000);

    await latestApkRelease("https://ppipac.example");
    await latestApkRelease("https://ppipac.example");

    const urls = fetchCalls(fetchMock).map(([url]) => url);
    expect(urls).toEqual([
      "https://ppipac.example/downloads/latest.json?t=1000",
      "https://ppipac.example/downloads/latest.json?t=2000",
    ]);
  });

  it.each([
    [
      "https://ppipac.example/",
      "https://ppipac.example/downloads/latest.json?t=1700000000000",
    ],
    [
      "https://ppipac.example/ppipac/",
      "https://ppipac.example/ppipac/downloads/latest.json?t=1700000000000",
    ],
    [
      "https://ppipac.example/ppipac",
      "https://ppipac.example/ppipac/downloads/latest.json?t=1700000000000",
    ],
    [
      "https://ppipac.example/ppipac?token=abc",
      "https://ppipac.example/ppipac/downloads/latest.json?token=abc&t=1700000000000",
    ],
    [
      "https://ppipac.example/ppipac/?token=abc",
      "https://ppipac.example/ppipac/downloads/latest.json?token=abc&t=1700000000000",
    ],
  ])("handles the server URL %s", async (serverUrl, expectedUrl) => {
    const fetchMock = vi.fn(async () => jsonResponse(manifest));
    vi.stubGlobal("fetch", fetchMock);

    await latestApkRelease(serverUrl);

    expect(fetchCalls(fetchMock)[0]?.[0]).toBe(expectedUrl);
  });

  it("resolves a relative APK path against the server even when the input had a query", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ ...manifest, apk_url: "/downloads/app.apk" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const release = await latestApkRelease(
      "https://ppipac.example/ppipac?token=abc",
    );

    expect(release?.apk_url).toBe(
      "https://ppipac.example/ppipac/downloads/app.apk",
    );
  });

  it("returns null for non-ok 4xx and malformed responses without throwing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "missing" }, 404)),
    );
    await expect(
      latestApkRelease("https://ppipac.example"),
    ).resolves.toBeNull();
    expect(mocks.reportNetworkContact).toHaveBeenCalledTimes(1);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ version: "", apk_url: "/app.apk" })),
    );
    await expect(
      latestApkRelease("https://ppipac.example"),
    ).resolves.toBeNull();
  });

  it("throws a transient server error for manifest 5xx responses", async () => {
    for (const status of [500, 502, 503, 504]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => jsonResponse({ error: "down" }, status)),
      );
      await expect(
        latestApkRelease("https://ppipac.example"),
      ).rejects.toThrow(`The update server answered ${status}.`);
    }
  });

  it("reports a network failure and rethrows the original error", async () => {
    const error = new Error("offline");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw error;
      }),
    );

    await expect(
      latestApkRelease("https://ppipac.example"),
    ).rejects.toBe(error);
    expect(mocks.reportNetworkFailure).toHaveBeenCalledTimes(1);
    expect(mocks.reportNetworkContact).not.toHaveBeenCalled();
  });

  it("does not fetch outside a standalone Android build", async () => {
    mocks.platform.OS = "ios";
    const fetchMock = vi.fn(async () => jsonResponse(manifest));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      latestApkRelease("https://ppipac.example"),
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("checkForMobileUpdate", () => {
  it("selects a strictly newer manifest through the cache-busted fetch", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(manifest));
    vi.stubGlobal("fetch", fetchMock);

    const update = await checkForMobileUpdate("https://ppipac.example");

    expect(fetchCalls(fetchMock)[0]?.[0]).toBe(
      "https://ppipac.example/downloads/latest.json?t=1700000000000",
    );
    expect(update?.version).toBe("0.7.1");
  });
});
