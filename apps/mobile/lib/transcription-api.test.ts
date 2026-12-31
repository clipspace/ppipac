import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-file-system/legacy", () => ({}));
vi.mock("expo-file-system", () => ({}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-sqlite/kv-store", () => ({ default: {} }));

import { ApiError } from "@ppipac/client-core";

import {
  api,
  describeError,
  setApiBaseUrl,
  setApiToken,
} from "./api";
import { transcriptionErrorKind } from "./transcription";
import { translateCurrent } from "./i18n/locales";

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

function lastCall(fetchMock: ReturnType<typeof answer>) {
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  return {
    path: new URL(url).pathname,
    method: init?.method,
    body: init?.body ? String(init.body) : null,
  };
}

afterEach(() => {
  setApiToken(null);
  vi.unstubAllGlobals();
});

describe("transcribeMessage", () => {
  it("POSTs to /messages/:id/transcribe and returns a ready result", async () => {
    const fetchMock = answer(
      {
        message_id: "msg-1",
        status: "ready",
        text: " hello ",
        language: "en",
      },
      200,
    );
    const result = await api.transcribeMessage("msg/1");
    expect(lastCall(fetchMock)).toEqual({
      path: "/api/v1/messages/msg%2F1/transcribe",
      method: "POST",
      body: "{}",
    });
    expect(result).toEqual({
      message_id: "msg-1",
      status: "ready",
      text: "hello",
      language: "en",
      error: null,
    });
  });

  it("accepts the 202 pending response", async () => {
    answer({ message_id: "msg-1", status: "pending" }, 202);
    await expect(api.transcribeMessage("msg-1")).resolves.toEqual({
      message_id: "msg-1",
      status: "pending",
      text: null,
      language: null,
      error: null,
    });
  });

  it("rejects a malformed success body", async () => {
    answer({}, 200);
    const error = await api.transcribeMessage("msg-1").catch((cause) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(500);
    expect((error as ApiError).code).toBe("invalid_response");
  });
});

describe("getTranscript", () => {
  it("GETs /messages/:id/transcript and normalizes ready/failed/none", async () => {
    const fetchMock = answer(
      { message_id: "msg-1", status: "ready", text: "text" },
      200,
    );
    const ready = await api.getTranscript("msg-1");
    expect(lastCall(fetchMock)).toEqual({
      path: "/api/v1/messages/msg-1/transcript",
      method: "GET",
      body: null,
    });
    expect(ready).toMatchObject({ status: "ready", text: "text" });

    answer(
      { message_id: "msg-1", status: "failed", error: "not_audio" },
      200,
    );
    await expect(api.getTranscript("msg-1")).resolves.toMatchObject({
      status: "failed",
      error: "not_audio",
    });

    answer({ message_id: "msg-1", status: "none" }, 200);
    await expect(api.getTranscript("msg-1")).resolves.toMatchObject({
      status: "none",
    });
  });
});

describe("transcription error mapping", () => {
  it("surfaces 423 as locked and 400/422 not_audio as a friendly error", async () => {
    answer({ error: { code: "locked", message: "Locked" } }, 423);
    const locked = await api.transcribeMessage("msg-1").catch((cause) => cause);
    expect(locked).toBeInstanceOf(ApiError);
    expect((locked as ApiError).status).toBe(423);
    expect(transcriptionErrorKind(locked)).toBe("locked");
    expect(describeError(locked)).toBe(translateCurrent("err.vaultLocked"));

    answer(
      { error: { code: "not_audio", message: "Not an audio message" } },
      400,
    );
    const notAudio = await api.transcribeMessage("msg-1").catch((cause) => cause);
    expect(transcriptionErrorKind(notAudio)).toBe("notAudio");
    expect(describeError(notAudio)).toBe(
      translateCurrent("voice.transcriptionNotAudio"),
    );

    answer(
      { error: { code: "not_audio", message: "Not an audio message" } },
      422,
    );
    const unprocessable = await api.getTranscript("msg-1").catch((cause) => cause);
    expect(transcriptionErrorKind(unprocessable)).toBe("notAudio");
  });

  it("maps missing endpoints and transport failures", async () => {
    answer({ error: { code: "not_found", message: "missing" } }, 405);
    const missing = await api.getTranscript("msg-1").catch((cause) => cause);
    expect(transcriptionErrorKind(missing)).toBe("unsupported");

    const fetchMock = vi.fn(async () => {
      throw new TypeError("Network request failed");
    });
    vi.stubGlobal("fetch", fetchMock);
    setApiBaseUrl("http://server.test");
    setApiToken("token");
    const offline = await api.transcribeMessage("msg-1").catch((cause) => cause);
    expect(offline).toBeInstanceOf(ApiError);
    expect(transcriptionErrorKind(offline)).toBe("offline");
  });
});
