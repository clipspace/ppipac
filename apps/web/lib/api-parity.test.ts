import { afterEach, describe, expect, it, vi } from "vitest";

import { api, configureApi, setApiToken } from "@/lib/api";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  configureApi({
    getToken: () => null,
    onUnauthorized: null,
    onLocked: null,
  });
  setApiToken(null);
  vi.unstubAllGlobals();
});

describe("web parity API wiring", () => {
  it("searches the directory and normalizes malformed rows", async () => {
    setApiToken("token");
    const fetchMock = vi.fn(async () =>
      json({
        status: "ok",
        query: "alice",
        partial: true,
        contacts: [
          {
            source: "telegram",
            title: "Alice",
            remote_id: "42",
            action: "create",
            existing_chat: false,
          },
          { source: "myspace", title: "skip" },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await api.directorySearch("  alice  ", { limit: 10 });
    expect(result.partial).toBe(true);
    expect(result.contacts).toHaveLength(1);
    const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/api/v1/directory/search?");
    expect(url).toContain("q=alice");
    expect(url).toContain("limit=10");
  });

  it("starts a direct chat and creates an SMS chat", async () => {
    setApiToken("token");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          status: "ok",
          chat: { id: "chat-1", title: "Alice" },
          chat_id: "chat-1",
          created: true,
        }),
      )
      .mockResolvedValueOnce(
        json({ id: "sms-1", title: "+420777123456", kind: "direct" }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const started = await api.startDirectChat({
      source: "whatsapp",
      remote_id: "420777123456@s.whatsapp.net",
      title: "Alice",
    });
    expect(started.chat_id).toBe("chat-1");
    expect(started.created).toBe(true);

    const sms = await api.createSmsChat("+420777123456");
    expect(sms.id).toBe("sms-1");
    const [url, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toContain("/api/v1/sms/chats");
    expect(JSON.parse(String(init.body))).toEqual({ phone: "+420777123456" });
  });

  it("sends notification_level with the legacy muted flag and returns mute_result", async () => {
    setApiToken("token");
    const fetchMock = vi.fn(async () =>
      json({
        id: "chat-1",
        title: "Alice",
        muted: false,
        notification_level: "mentions",
        mute_result: {
          applied: false,
          reason: "mentions_only_unsupported",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await api.updateChat("chat-1", {
      notification_level: "mentions",
      muted: false,
    });
    expect(response.mute_result).toEqual({
      applied: false,
      reason: "mentions_only_unsupported",
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/api/v1/chats/chat-1");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({
      notification_level: "mentions",
      muted: false,
    });
  });

  it("syncs deltas with deleted_chat_ids", async () => {
    setApiToken("token");
    const fetchMock = vi.fn(async () =>
      json({
        chats: [],
        messages: [],
        contacts: [],
        whatsapp: { state: "disconnected" },
        cursor: "cursor-2",
        has_more: false,
        deleted_chat_ids: ["old-chat"],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const payload = await api.sync("since-1", { messages: false });
    expect(payload.deleted_chat_ids).toEqual(["old-chat"]);
    const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/api/v1/sync?");
    expect(url).toContain("messages=0");
  });
});
