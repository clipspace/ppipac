import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  uploadOutboxMedia: vi.fn(),
  data: new Map<string, string>(),
}));

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
vi.mock("expo-file-system/legacy", () => ({
  documentDirectory: null,
  getInfoAsync: async () => ({ exists: true }),
}));
vi.mock("./api", () => ({
  api: { sendMessage: mocks.sendMessage },
  describeError: () => "error",
  getConnectivity: () => ({ state: "online" }),
  probeConnectivity: async () => true,
  subscribeConnectivity: () => () => undefined,
}));
vi.mock("./kv", () => ({
  kv: {
    getItem: async (key: string) => mocks.data.get(key) ?? null,
    setItem: async (key: string, value: string) => void mocks.data.set(key, value),
    removeItem: async (key: string) => void mocks.data.delete(key),
    getAllKeys: async () => [...mocks.data.keys()],
  },
}));
vi.mock("./query", () => ({
  queryClient: { getQueryData: () => undefined, setQueryData: () => undefined },
  queryKeys: { messages: (id: string) => ["messages", id], chats: ["chats"] },
  invalidateChatMedia: () => undefined,
}));
vi.mock("./update-network-state", () => ({
  subscribeUpdateNetwork: () => () => undefined,
}));
vi.mock("./outbox-upload", () => ({
  prepareOutboxMediaInputs: async (inputs: unknown) => inputs,
  uploadOutboxMedia: mocks.uploadOutboxMedia,
}));

import {
  cancelOutboxMessage,
  enqueueOutboxMessage,
  getOutboxEntryByClientId,
  setOutboxAuthState,
} from "./outbox-runtime";

const send = (id: string) =>
  enqueueOutboxMessage({
    userId: "u1",
    chatId: "c1",
    body: { client_id: id, text: id },
  });
const sent = () => mocks.sendMessage.mock.calls.map((call) => call[1].client_id);

describe("cancelling an outbox message", () => {
  afterEach(async () => {
    await setOutboxAuthState("signed_out", null);
    mocks.sendMessage.mockReset();
    mocks.data.clear();
  });

  it("wakes the messages that waited behind it", async () => {
    await setOutboxAuthState("unlocked", "u1");
    mocks.sendMessage.mockRejectedValueOnce({ status: 503, code: "unavailable" });
    mocks.sendMessage.mockImplementation(async (_chat, body) => ({
      id: `server-${body.client_id}`,
      status: "sent",
      ...body,
    }));
    await send("first");
    await vi.waitFor(() =>
      expect(getOutboxEntryByClientId("first")?.attempts).toBe(1),
    );
    await send("second");
    expect(sent()).toEqual(["first"]);
    await cancelOutboxMessage("first");
    await vi.waitFor(() => expect(sent()).toEqual(["first", "second"]), {
      timeout: 1_000,
    });
  });

  it("deletes a refused message without disturbing the ones after it", async () => {
    await setOutboxAuthState("unlocked", "u1");
    mocks.sendMessage.mockRejectedValueOnce({ status: 413, code: "file_too_large" });
    mocks.sendMessage.mockImplementation(async (_chat, body) => ({
      id: `server-${body.client_id}`,
      status: "sent",
      ...body,
    }));
    await send("refused");
    await send("next");
    await vi.waitFor(() => expect(sent()).toEqual(["refused", "next"]));
    expect(getOutboxEntryByClientId("refused")?.status).toBe("failed");
    await cancelOutboxMessage("refused");
    expect(getOutboxEntryByClientId("refused")).toBeNull();
    await send("later");
    await vi.waitFor(() => expect(sent()).toEqual(["refused", "next", "later"]));
  });
});
