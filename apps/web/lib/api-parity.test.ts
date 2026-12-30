import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  api,
  configureApi,
  setApiToken,
} from "@/lib/api";
import {
  formatMediaSize,
  isDispatchUncertain,
  isSettledDeliveryStatus,
  isUnavailableViewOnceStub,
  mediaUnavailableText,
  messageMissingMedia,
  normalizeAccount,
} from "@/lib/beta";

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

describe("web WhatsApp and media helper parity", () => {
  it("unwraps WhatsApp status envelopes and sends phone pairing bodies", async () => {
    setApiToken("token");
    const reconnecting = {
      state: "reconnecting",
      connected: false,
      phone_number: null,
      last_error: null,
      last_error_code: null,
      updated_at: "2026-12-30T12:00:00.000Z",
      sequence: 7,
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ status: reconnecting }, 202))
      .mockResolvedValueOnce(
        json(
          {
            status: {
              ...reconnecting,
              state: "disconnected",
              sequence: 8,
              updated_at: "2026-12-30T12:00:01.000Z",
            },
          },
          202,
        ),
      )
      .mockResolvedValueOnce(json({ ok: true }))
      .mockResolvedValueOnce(json(reconnecting));
    vi.stubGlobal("fetch", fetchMock);

    const started = await api.startWhatsApp({
      phoneNumber: "+420777123456",
      replace: true,
    });
    expect(started.state).toBe("reconnecting");
    expect(started.sequence).toBe(7);
    const [startUrl, startInit] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(startUrl).toContain("/api/v1/whatsapp/session");
    expect(startInit.method).toBe("POST");
    expect(JSON.parse(String(startInit.body))).toEqual({
      phone_number: "+420777123456",
      replace: true,
    });

    const stopped = await api.stopWhatsApp();
    expect(stopped.state).toBe("disconnected");
    expect(stopped.sequence).toBe(8);
    const [stopUrl, stopInit] = fetchMock.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ];
    expect(stopUrl).toContain("/api/v1/whatsapp/stop");
    expect(stopInit.method).toBe("POST");

    // Current servers answer logout `{ok:true}`; old ones may return status.
    const loggedOut = await api.logoutWhatsApp();
    expect(loggedOut.state).toBe("disconnected");
    expect(loggedOut.connected).toBe(false);
    expect(loggedOut.last_error_code).toBe("logged_out");

    const status = await api.whatsappStatus();
    expect(status.state).toBe("reconnecting");
    expect(status.updated_at).toBe("2026-12-30T12:00:00.000Z");

    // No-argument start keeps the legacy no-body request.
    fetchMock.mockResolvedValueOnce(json(reconnecting, 202));
    await api.startWhatsApp();
    const [, bareInit] = fetchMock.mock.calls[4] as unknown as [
      string,
      RequestInit,
    ];
    expect(bareInit.body).toBeUndefined();
  });

  it("maps media error codes to honest inline copy", () => {
    expect(new ApiError(404, "media_restoring", "x").displayMessage).toBe(
      "This media is still being restored. Try again in a moment.",
    );
    expect(new ApiError(404, "media_missing", "x").displayMessage).toBe(
      "This media is no longer available.",
    );
    expect(new ApiError(502, "media_damaged", "x").displayMessage).toBe(
      "This media file is damaged.",
    );
    expect(new ApiError(503, "media_drive_unreachable", "x").displayMessage).toBe(
      "Google Drive is not responding. Try again.",
    );
    expect(new ApiError(503, "media_drive_access", "x").displayMessage).toBe(
      "Connect Google Drive again to open this file.",
    );
    expect(new ApiError(409, "pin_limit", "x").displayMessage).toBe(
      "This chat already has 3 pinned messages.",
    );
    expect(new ApiError(429, "rate_limited", "x").displayMessage).toBe(
      "Too many requests. Try again in a moment.",
    );
  });

  it("queries chat media with metadata fields and attachment query args", async () => {
    setApiToken("token");
    const item = {
      message_id: "11111111-1111-1111-1111-111111111111",
      kind: "file",
      sender_id: "bob",
      sender_name: "Bob",
      timestamp: "2026-12-30T12:00:00.000Z",
      media_id: "22222222-2222-2222-2222-222222222222",
      media_kind: "document",
      mime_type: "application/pdf",
      file_name: "notes.pdf",
      size_bytes: 2048,
      duration_ms: null,
      thumbnail_available: false,
      text: null,
      url: null,
      label: null,
    };
    const fetchMock = vi.fn(async () =>
      json({
        items: [item],
        has_more: true,
        next_cursor: "cursor-1",
        counts: { all: 1, photo: 0, video: 0, sticker: 0, link: 0, file: 1, audio: 0 },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const page = await api.chatMedia("chat/1", {
      kind: "file",
      before: "cursor-0",
      limit: 25,
    });
    expect(page.items[0]).toMatchObject(item);
    expect(page.counts.file).toBe(1);
    const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/api/v1/chats/chat%2F1/media?");
    expect(url).toContain("kind=file");
    expect(url).toContain("before=cursor-0");
    expect(url).toContain("limit=25");
  });

  it("requests thumbnail width variants and compact message pages", async () => {
    setApiToken("token");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(new Blob(["jpeg"], { type: "image/jpeg" }), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
      )
      .mockResolvedValueOnce(
        json({ messages: [], has_more: false, next_cursor: null }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await api.mediaBlob("media-1", { thumbnail: true, width: 1280 });
    const [thumbUrl] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(thumbUrl).toContain("/api/v1/media/media-1/thumbnail?");
    expect(thumbUrl).toContain("w=1280");

    await api.listMessages("chat-1", { compact: true, thread_id: "root" });
    const [listUrl] = fetchMock.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ];
    expect(listUrl).toContain("thread_id=root");
    expect(listUrl).toContain("compact=1");
  });
});

describe("web group, leave and inbox API wiring", () => {
  const group = {
    remote_id: "120363-evt@g.us",
    subject: "Team",
    description: "Chat",
    announce: true,
    locked: false,
    approval_required: false,
    viewer_admin: "admin",
    participants: [
      { id: "111@s.whatsapp.net", name: "Ada", phone_number: null, admin: "admin" },
    ],
  };

  it("normalizes flat group reads and wrapped mutation responses", async () => {
    setApiToken("token");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(group))
      .mockResolvedValueOnce(
        json({ chat: { id: "chat-1", title: "New" }, group: { ...group, subject: "New" } }),
      )
      .mockResolvedValueOnce(
        json({ chat: { id: "chat-1" }, group: { ...group, description: "Desc" } }),
      )
      .mockResolvedValueOnce(
        json({
          chat: { id: "chat-1" },
          group: {
            ...group,
            participants: [
              ...group.participants,
              { id: "222@s.whatsapp.net", name: "Bob", phone_number: null, admin: null },
            ],
          },
        }),
      )
      .mockResolvedValueOnce(
        json({ chat: { id: "chat-1" }, group: { ...group, locked: true } }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const read = await api.chatGroup("chat-1");
    expect(read.subject).toBe("Team");
    expect(read.viewer_admin).toBe("admin");
    expect(read.participants[0]).toEqual(group.participants[0]);

    const subject = await api.updateGroupSubject("chat-1", "New");
    expect(subject.subject).toBe("New");
    const [subjectUrl, subjectInit] = fetchMock.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ];
    expect(subjectUrl).toContain("/api/v1/chats/chat-1/group/subject");
    expect(JSON.parse(String(subjectInit.body))).toEqual({ subject: "New" });

    const description = await api.updateGroupDescription("chat-1", "Desc");
    expect(description.description).toBe("Desc");
    const [descUrl, descInit] = fetchMock.mock.calls[2] as unknown as [
      string,
      RequestInit,
    ];
    expect(descUrl).toContain("/api/v1/chats/chat-1/group/description");
    expect(JSON.parse(String(descInit.body))).toEqual({ description: "Desc" });

    const members = await api.updateGroupParticipants(
      "chat-1",
      "promote",
      ["222@s.whatsapp.net"],
    );
    expect(members.participants).toHaveLength(2);
    const [, membersInit] = fetchMock.mock.calls[3] as unknown as [
      string,
      RequestInit,
    ];
    expect(JSON.parse(String(membersInit.body))).toEqual({
      action: "promote",
      participants: ["222@s.whatsapp.net"],
    });

    const settings = await api.updateGroupSettings("chat-1", { locked: true });
    expect(settings.locked).toBe(true);
    const [settingsUrl, settingsInit] = fetchMock.mock.calls[4] as unknown as [
      string,
      RequestInit,
    ];
    expect(settingsUrl).toContain("/api/v1/chats/chat-1/group/settings");
    expect(JSON.parse(String(settingsInit.body))).toEqual({ locked: true });
  });

  it("wires leave group, mark-all-read, private reply and assistant chat", async () => {
    setApiToken("token");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ ok: true, chat_id: "chat-1" }))
      .mockResolvedValueOnce(
        json({ chats: [{ id: "chat-1", unread_count: 0 }], has_more: false }),
      )
      .mockResolvedValueOnce(
        json({ chats: [], has_more: false }),
      )
      .mockResolvedValueOnce(
        json({ id: "dm-1", title: "Alice", source: "whatsapp", kind: "direct" }),
      )
      .mockResolvedValueOnce(
        json({ id: "assistant-1", title: "clip pal", source: "local", kind: "direct" }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.leaveGroup("chat-1")).resolves.toBeUndefined();
    const [leaveUrl, leaveInit] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(leaveUrl).toContain("/api/v1/chats/chat-1/leave");
    expect(leaveInit.method).toBe("POST");

    const marked = await api.markAllRead("whatsapp");
    expect(marked.chats).toHaveLength(1);
    const [markUrl, markInit] = fetchMock.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ];
    expect(markUrl).toContain("/api/v1/chats/read");
    expect(JSON.parse(String(markInit.body))).toEqual({ source: "whatsapp" });

    await api.markAllRead();
    const [, markAllInit] = fetchMock.mock.calls[2] as unknown as [
      string,
      RequestInit,
    ];
    expect(JSON.parse(String(markAllInit.body))).toEqual({});

    const dm = await api.openDirectChatFromMessage("msg-1");
    expect(dm.id).toBe("dm-1");
    const [dmUrl, dmInit] = fetchMock.mock.calls[3] as unknown as [
      string,
      RequestInit,
    ];
    expect(dmUrl).toContain("/api/v1/chats/direct/from-message");
    expect(JSON.parse(String(dmInit.body))).toEqual({ message_id: "msg-1" });

    const assistant = await api.openAssistantChat();
    expect(assistant.id).toBe("assistant-1");
    expect(fetchMock.mock.calls[4]?.[0]).toContain("/api/v1/assistant/chat");
  });
});

describe("beta handler and placeholder parity helpers", () => {
  it("normalizes account state while preserving reconnecting and freshness fields", () => {
    const account = normalizeAccount({
      id: "acc-1",
      source: "whatsapp",
      displayName: "WhatsApp",
      status: "reconnecting",
      last_error: "connection dropped",
      last_error_code: "network",
      created_at: "2026-12-30T10:00:00.000Z",
      updated_at: "2026-12-30T10:00:10.000Z",
      sequence: 12,
    });
    expect(account).toMatchObject({
      id: "acc-1",
      display_name: "WhatsApp",
      status: "reconnecting",
      last_error: "connection dropped",
      last_error_code: "network",
      updated_at: "2026-12-30T10:00:10.000Z",
      sequence: 12,
    });
    expect(
      normalizeAccount({ id: "acc-2", source: "telegram", status: "disconnected" })
        ?.status,
    ).toBe("disconnected");
    expect(
      normalizeAccount({ id: "acc-3", source: "telegram", status: "mystery" })
        ?.status,
    ).toBe("disconnected");
    expect(normalizeAccount({ id: "acc-4", source: "myspace" })).toBeNull();
  });

  it("maps missing-media reasons to the same copy as mobile", () => {
    expect(formatMediaSize(512)).toBe("512 B");
    expect(formatMediaSize(1536)).toBe("1.5 KB");
    expect(formatMediaSize(2048)).toBe("2.0 KB");
    expect(formatMediaSize(12 * 1024 * 1024)).toBe("12 MB");
    expect(formatMediaSize(Number.NaN)).toBeNull();

    expect(
      mediaUnavailableText("document", {
        media_unavailable: true,
        media_unavailable_reason: "upload_failed(413)",
        media_unavailable_size: 12 * 1024 * 1024,
      }),
    ).toEqual({
      title: "Document (12 MB)",
      detail: "Too large to archive on your server.",
    });
    expect(
      mediaUnavailableText("video", {
        media_unavailable_reason: "fetch_failed(404)",
      })?.detail,
    ).toBe("Expired on WhatsApp.");
    expect(
      mediaUnavailableText("video", {
        media_unavailable_reason: "no_media_url",
      })?.detail,
    ).toBe("WhatsApp didn't provide this file.");
    expect(
      mediaUnavailableText("document", {
        media_unavailable_reason: "upload_failed(423)",
      })?.detail,
    ).toBe("Your vault was locked when it arrived.");
    expect(
      mediaUnavailableText("image", {
        media_unavailable_reason: "history_skipped",
        media_unavailable_size: 2048,
      }),
    ).toEqual({
      title: "Photo (2.0 KB)",
      detail: "Older history media was not downloaded.",
    });
    expect(mediaUnavailableText("document", null)).toEqual({
      title: "Document unavailable",
      detail: "This attachment was not archived.",
    });
    expect(mediaUnavailableText("text", null)).toBeNull();
    expect(mediaUnavailableText("voice", null)).toEqual({
      title: "Audio unavailable",
      detail: "This attachment was not archived.",
    });
    const viewOnce = {
      title: "View-once media unavailable",
      detail:
        "This view-once media could not be opened. It may have already been viewed.",
      genericViewOnce: true,
    };
    expect(
      mediaUnavailableText("image", {
        media_unavailable_reason: "view_once_unavailable",
      }),
    ).toEqual(viewOnce);
    expect(
      mediaUnavailableText("unknown", null, { viewOnce: true }),
    ).toEqual(viewOnce);
    expect(
      mediaUnavailableText("system", {
        content_type: "view_once_unavailable",
      }),
    ).toEqual(viewOnce);
    expect(
      mediaUnavailableText(
        "document",
        { media_unavailable_reason: "upload_failed(413)" },
        { locale: "cs" },
      )?.detail,
    ).toBe("Příliš velké na archivaci na vašem serveru.");
  });

  it("flags view-once stubs and missing media, and honours pending/deleted", () => {
    expect(
      isUnavailableViewOnceStub({
        media: null,
        deleted: false,
        status: "delivered",
        kind: "system",
        view_once: true,
        raw_metadata: {
          media_unavailable: true,
          content_type: "view_once_unavailable",
        },
      }),
    ).toBe(true);
    expect(
      isUnavailableViewOnceStub({
        media: null,
        deleted: false,
        status: "delivered",
        kind: "system",
        view_once: false,
        raw_metadata: null,
      }),
    ).toBe(false);
    expect(
      isUnavailableViewOnceStub({
        media: null,
        deleted: false,
        status: "delivered",
        kind: "image",
        view_once: true,
        raw_metadata: null,
      }),
    ).toBe(true);
    expect(
      isUnavailableViewOnceStub({
        media: null,
        deleted: false,
        status: "pending",
        kind: "image",
        view_once: true,
        raw_metadata: null,
      }),
    ).toBe(false);

    const base = {
      media: null,
      deleted: false,
      status: "delivered" as const,
      kind: "image" as const,
      view_once: true,
    };
    expect(messageMissingMedia(base)).toBe(true);
    expect(messageMissingMedia({ ...base, kind: "system" })).toBe(true);
    expect(messageMissingMedia({ ...base, status: "pending" })).toBe(false);
    expect(messageMissingMedia({ ...base, deleted: true })).toBe(false);
    expect(
      messageMissingMedia({ ...base, view_once: false, kind: "document" }),
    ).toBe(true);
    expect(
      messageMissingMedia({ ...base, view_once: false, kind: "text" }),
    ).toBe(false);
  });

  it("distinguishes settled delivery status and dispatch_uncertain", () => {
    expect(isSettledDeliveryStatus("sent")).toBe(true);
    expect(isSettledDeliveryStatus("delivered")).toBe(true);
    expect(isSettledDeliveryStatus("read")).toBe(true);
    expect(isSettledDeliveryStatus("pending")).toBe(false);
    expect(isSettledDeliveryStatus("failed")).toBe(false);

    expect(
      isDispatchUncertain({
        dispatch_uncertain: true,
        raw_metadata: null,
      }),
    ).toBe(true);
    expect(
      isDispatchUncertain({
        dispatch_uncertain: false,
        raw_metadata: { dispatch_uncertain: true } as never,
      }),
    ).toBe(true);
    expect(
      isDispatchUncertain({
        raw_metadata: {
          send_error: { dispatch_uncertain: true },
        } as never,
      }),
    ).toBe(true);
    expect(
      isDispatchUncertain({
        dispatch_uncertain: false,
        raw_metadata: { send_error: { code: "unconfirmed" } } as never,
      }),
    ).toBe(false);
    expect(isDispatchUncertain({ raw_metadata: null })).toBe(false);
  });
});
