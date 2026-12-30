import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  uploadOutboxMedia: vi.fn(),
  appendNotification: vi.fn(),
  data: new Map<string, string>(),
  drafts: new Map<string, string>(),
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
vi.mock("./local-prefs", () => ({
  readDraft: async (chatId: string) => mocks.drafts.get(chatId) ?? "",
  saveDraft: async (chatId: string, text: string) =>
    void mocks.drafts.set(chatId, text),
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
vi.mock("./notification-thread", () => ({
  appendSentNotificationForMessage: mocks.appendNotification,
}));

import {
  cancelOutboxMessage,
  enqueueOutboxMessage,
  getOutboxEntryByClientId,
  getOutboxSnapshot,
  outboxClientIds,
  processOutboxServerMessage,
  retryOutboxNow,
  setOutboxAuthState,
} from "./outbox-runtime";
import { outboxWaitReason } from "./send-error";
import { stagedDrafts } from "./staged-draft-store";

const send = (id: string) =>
  enqueueOutboxMessage({
    userId: "u1",
    chatId: "c1",
    body: { client_id: id, text: id },
  });
const sent = () => mocks.sendMessage.mock.calls.map((call) => call[1].client_id);

describe("outbox runtime", () => {
  afterEach(async () => {
    await setOutboxAuthState("signed_out", null);
    mocks.sendMessage.mockReset();
    mocks.appendNotification.mockReset();
    mocks.data.clear();
    mocks.drafts.clear();
  });

  it("appends outbox sent messages to the active notification thread", async () => {
    await setOutboxAuthState("unlocked", "u1");
    mocks.sendMessage.mockImplementation(async (chatId, body) => ({
      id: `server-${body.client_id}`,
      chat_id: chatId,
      status: "sent",
      kind: body.media_ids?.length ? "image" : "text",
      text: body.text ?? null,
      timestamp: "2026-12-30T10:00:00.000Z",
      ...body,
    }));
    await send("notify-1");
    await vi.waitFor(() => expect(mocks.appendNotification).toHaveBeenCalled());
    expect(mocks.appendNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "server-notify-1",
        chat_id: "c1",
      }),
      expect.objectContaining({ chatId: "c1", clientId: "notify-1" }),
    );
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

  it("clears a draft left by a crash once its message is delivered", async () => {
    // The composer never got to clear this caption before the app closed.
    mocks.drafts.set("c1", "caption");
    await stagedDrafts.save("c1", {
      items: [],
      viewOnce: false,
      sending: { text: "caption", clientId: "caption" },
    });
    mocks.sendMessage.mockImplementation(async (_chat, body) => ({
      id: "server-1",
      status: "sent",
      ...body,
    }));
    await setOutboxAuthState("locked", "u1");
    await send("caption");
    expect((await outboxClientIds("u1")).has("caption")).toBe(true);
    await setOutboxAuthState("unlocked", "u1");
    await vi.waitFor(() => expect(mocks.drafts.get("c1")).toBe(""));
    expect(await stagedDrafts.read("c1")).toBeNull();
  });
});

describe("Send now", () => {
  afterEach(async () => {
    await setOutboxAuthState("signed_out", null);
    mocks.sendMessage.mockReset();
    mocks.appendNotification.mockReset();
    mocks.data.clear();
    mocks.drafts.clear();
  });

  it("tries right away, says why it failed again and then delivers", async () => {
    await setOutboxAuthState("unlocked", "u1");
    mocks.sendMessage.mockImplementation(async (_chat, body) => ({
      id: "server-1",
      ...body,
      status: "failed",
      raw_metadata: { send_error: { code: "not_connected", message: "x" } },
    }));
    await send("stuck");
    await vi.waitFor(() =>
      expect(getOutboxEntryByClientId("stuck")?.attempts).toBe(1),
    );
    await retryOutboxNow();
    expect(sent()).toEqual(["stuck", "stuck"]);
    expect(outboxWaitReason(getOutboxSnapshot().entries)).toEqual({
      chatId: "c1",
      detailKey: "message.sendError.session",
    });

    mocks.sendMessage.mockImplementation(async (_chat, body) => ({
      id: "server-1",
      ...body,
      status: "sent",
    }));
    await retryOutboxNow();
    expect(getOutboxSnapshot().entries).toEqual([]);
    expect(outboxWaitReason(getOutboxSnapshot().entries)).toBeNull();
  });

  it("retries a permanently failed entry when Send now is tapped", async () => {
    await setOutboxAuthState("unlocked", "u1");
    mocks.sendMessage.mockRejectedValueOnce({ status: 413, code: "file_too_large" });
    await send("refused");
    await vi.waitFor(() =>
      expect(getOutboxEntryByClientId("refused")?.status).toBe("failed"),
    );
    expect(sent()).toEqual(["refused"]);
    mocks.sendMessage.mockImplementation(async (_chat, body) => ({
      id: "server-refused",
      ...body,
      status: "sent",
    }));
    await retryOutboxNow();
    await vi.waitFor(() => expect(getOutboxSnapshot().entries).toEqual([]));
    expect(sent()).toEqual(["refused", "refused"]);
  });

  it("accepts a pending HTTP row with a remote_id as sent without keeping the queue open", async () => {
    await setOutboxAuthState("unlocked", "u1");
    mocks.sendMessage.mockImplementation(async (_chat, body) => ({
      id: "server-pending-ok",
      status: "pending",
      remote_id: "wa-remote-ok",
      ...body,
    }));
    await send("accepted-pending");
    await vi.waitFor(() => expect(getOutboxSnapshot().entries).toEqual([]));
    expect(getOutboxEntryByClientId("accepted-pending")).toBeNull();
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
  });
});

describe("outbox server-row reconciliation and queue-first sends", () => {
  afterEach(async () => {
    await setOutboxAuthState("signed_out", null);
    mocks.sendMessage.mockReset();
    mocks.appendNotification.mockReset();
    mocks.data.clear();
    mocks.drafts.clear();
  });

  const serverRow = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    id: "server-failed-1",
    chat_id: "c1",
    client_id: "unc-1",
    sender_id: "u1",
    direction: "outgoing",
    kind: "text",
    text: "hello",
    media: null,
    timestamp: "2026-12-30T10:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "failed",
    raw_metadata: {
      send_error: { code: "unconfirmed", message: "provider detail", at: "x" },
    },
    ...overrides,
  });

  it("auto-enqueues an unconfirmed server failed row under the same client_id", async () => {
    await setOutboxAuthState("unlocked", "u1");
    mocks.sendMessage.mockImplementation(async (_chat, body) => ({
      id: "server-sent-1",
      status: "sent",
      ...body,
    }));
    await processOutboxServerMessage(serverRow() as never);
    await vi.waitFor(() =>
      expect(mocks.sendMessage).toHaveBeenCalledWith(
        "c1",
        expect.objectContaining({ client_id: "unc-1", text: "hello" }),
      ),
    );
    await vi.waitFor(() => expect(getOutboxEntryByClientId("unc-1")).toBeNull());
  });

  it("reconciles an outbox entry when a canonical sent row arrives over WS/sync", async () => {
    await setOutboxAuthState("unlocked", "u1");
    mocks.sendMessage.mockImplementation(async (_chat, body) => ({
      id: "server-pending-1",
      status: "pending",
      ...body,
    }));
    await send("ws-reconcile");
    await vi.waitFor(() =>
      expect(getOutboxEntryByClientId("ws-reconcile")?.attempts).toBe(1),
    );
    await processOutboxServerMessage(
      serverRow({
        id: "server-sent-2",
        client_id: "ws-reconcile",
        text: "ws-reconcile",
        status: "sent",
        raw_metadata: null,
      }) as never,
    );
    expect(getOutboxEntryByClientId("ws-reconcile")).toBeNull();
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("reconciles a canonical pending row with a remote_id as accepted", async () => {
    await setOutboxAuthState("unlocked", "u1");
    mocks.sendMessage.mockImplementation(async (_chat, body) => ({
      id: `server-${body.client_id}`,
      status: "pending",
      remote_id: null,
      ...body,
    }));
    await send("ws-pending-accepted");
    await vi.waitFor(() =>
      expect(
        getOutboxEntryByClientId("ws-pending-accepted")?.attempts,
      ).toBe(1),
    );
    await processOutboxServerMessage(
      serverRow({
        id: "server-pending-2",
        client_id: "ws-pending-accepted",
        text: "ws-pending-accepted",
        status: "pending",
        remote_id: "wa-remote-9",
        raw_metadata: null,
      }) as never,
    );
    expect(getOutboxEntryByClientId("ws-pending-accepted")).toBeNull();
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("enqueues subsequent messages while a prior network send is still pending", async () => {
    await setOutboxAuthState("unlocked", "u1");
    mocks.sendMessage.mockImplementation(async (_chat, body) => ({
      id: `server-${body.client_id}`,
      status: "sent",
      ...body,
    }));
    let release!: (value: unknown) => void;
    mocks.sendMessage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    // Both local enqueues resolve promptly even though the first network send
    // is still hanging; the composer/UI is never blocked on the network.
    await Promise.all([send("first-pending"), send("second-while-pending")]);
    expect(getOutboxEntryByClientId("second-while-pending")?.status).toBe(
      "queued",
    );
    await vi.waitFor(() => expect(mocks.sendMessage).toHaveBeenCalledTimes(1));
    release({
      id: "server-first-pending",
      status: "sent",
      client_id: "first-pending",
      chat_id: "c1",
    });
    await vi.waitFor(() =>
      expect(getOutboxEntryByClientId("second-while-pending")).toBeNull(),
    );
    expect(mocks.sendMessage).toHaveBeenCalledTimes(2);
  });
});
