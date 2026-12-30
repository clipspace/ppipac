import { describe, expect, it } from "vitest";

import { ApiError, errorKindForStatus } from "@/lib/api";
import {
  buildWebSocketUrl,
  isChatParticipantsEvent,
  isPairingCodeEvent,
  isVaultEvent,
  parseRealtimeEvent,
  reconnectDelay,
  type RealtimeConnectionEventData,
} from "@/lib/ws";

describe("api error mapping", () => {
  it("maps contract statuses to kinds", () => {
    expect(errorKindForStatus(401)).toBe("unauthorized");
    expect(errorKindForStatus(410)).toBe("gone");
    expect(errorKindForStatus(423)).toBe("locked");
    expect(errorKindForStatus(502)).toBe("bridge_unavailable");
    expect(errorKindForStatus(0)).toBe("server_unreachable");
    expect(errorKindForStatus(418)).toBe("unknown");
  });

  it("produces honest display copy", () => {
    expect(new ApiError(423, "locked", "locked").displayMessage).toBe(
      "The vault is locked. Unlock to continue.",
    );
    expect(new ApiError(410, "gone", "gone").displayMessage).toBe(
      "This view-once media has already been opened.",
    );
    expect(new ApiError(502, "bad_gateway", "down").displayMessage).toBe(
      "The bridge for this source is not reachable.",
    );
    expect(new ApiError(501, "not_implemented", "down").displayMessage).toBe(
      "This server does not support that action yet.",
    );
    expect(
      new ApiError(409, "unsupported_capability", "no").displayMessage,
    ).toBe("This source does not support that action.");
    expect(new ApiError(0, "server_unreachable", "down").displayMessage).toBe(
      "The server cannot be reached. Check that it is running.",
    );
    expect(new ApiError(404, "media_restoring", "x").displayMessage).toBe(
      "This media is still being restored. Try again in a moment.",
    );
    expect(new ApiError(404, "media_missing", "x").displayMessage).toBe(
      "This media is no longer available.",
    );
  });
});

describe("websocket helpers", () => {
  it("builds an encoded token query from the api origin", () => {
    const url = new URL(buildWebSocketUrl("token with spaces"));
    expect(url.protocol).toBe("ws:");
    expect(url.pathname).toBe("/api/v1/ws");
    expect(url.searchParams.get("token")).toBe("token with spaces");
  });

  it("backs off exponentially with a cap", () => {
    expect(reconnectDelay(1)).toBeGreaterThanOrEqual(1_000);
    expect(reconnectDelay(1)).toBeLessThan(1_600);
    expect(reconnectDelay(8)).toBeLessThanOrEqual(30_500);
  });

  it("rejects malformed and empty-type frames", () => {
    expect(parseRealtimeEvent("not json")).toBeNull();
    expect(parseRealtimeEvent("null")).toBeNull();
    expect(parseRealtimeEvent(JSON.stringify({ type: "" }))).toBeNull();
    expect(parseRealtimeEvent(JSON.stringify({ data: {} }))).toBeNull();
  });

  it("keeps pairing_code, chat.participants and vault events narrowable", () => {
    const code = parseRealtimeEvent(
      JSON.stringify({
        type: "whatsapp.pairing_code",
        data: {
          code: "ABCD1234",
          phone_number: "+420777123456",
          expires_at: "2026-12-30T12:01:00.000Z",
        },
      }),
    );
    expect(code).not.toBeNull();
    expect(code !== null && isPairingCodeEvent(code)).toBe(true);
    if (code && isPairingCodeEvent(code)) {
      expect(code.data.code).toBe("ABCD1234");
      expect(code.data.expires_at).toBe("2026-12-30T12:01:00.000Z");
    }

    const participants = parseRealtimeEvent(
      JSON.stringify({
        type: "chat.participants",
        data: {
          chat_id: "chat-1",
          participants: [
            { id: "1@s.whatsapp.net", name: "Ada", phone_number: null, admin: "admin" },
          ],
        },
      }),
    );
    expect(participants !== null && isChatParticipantsEvent(participants)).toBe(true);
    if (participants && isChatParticipantsEvent(participants)) {
      expect(participants.data.participants).toHaveLength(1);
    }

    const vault = parseRealtimeEvent(JSON.stringify({ type: "vault.locked", data: {} }));
    expect(vault !== null && isVaultEvent(vault)).toBe(true);
    const receipt = parseRealtimeEvent(
      JSON.stringify({
        type: "receipt",
        data: {
          chat_id: "chat-1",
          message_ids: ["m1"],
          status: "delivered",
          timestamp: "2026-12-30T12:00:00.000Z",
        },
      }),
    );
    expect(receipt !== null && isVaultEvent(receipt)).toBe(false);
  });

  it("preserves connection freshness fields and delivery/media metadata", () => {
    const connection = parseRealtimeEvent(
      JSON.stringify({
        type: "connection",
        data: {
          account_id: "acc-1",
          source: "whatsapp",
          status: "reconnecting",
          connected: false,
          last_error: null,
          last_error_code: null,
          updated_at: "2026-12-30T12:00:02.000Z",
          sequence: 9,
        },
      }),
    );
    expect(connection?.type).toBe("connection");
    if (connection?.type === "connection") {
      const data = connection.data as RealtimeConnectionEventData;
      expect(data.status).toBe("reconnecting");
      expect(data.updated_at).toBe("2026-12-30T12:00:02.000Z");
      expect(data.sequence).toBe(9);
    }

    const status = parseRealtimeEvent(
      JSON.stringify({
        type: "whatsapp.status",
        data: {
          state: "disconnected",
          connected: false,
          phone_number: null,
          last_error: null,
          updated_at: "2026-12-30T12:00:03.000Z",
          sequence: 10,
        },
      }),
    );
    expect(status?.type).toBe("whatsapp.status");
    if (status?.type === "whatsapp.status") {
      expect(status.data.state).toBe("disconnected");
      expect(status.data.updated_at).toBe("2026-12-30T12:00:03.000Z");
      expect(status.data.sequence).toBe(10);
    }

    const receipt = parseRealtimeEvent(
      JSON.stringify({
        type: "receipt",
        data: {
          chat_id: "chat-1",
          message_ids: ["m1", "m2"],
          status: "read",
          timestamp: "2026-12-30T12:00:04.000Z",
          reads: [
            {
              message_id: "m1",
              remote_id: "1@s.whatsapp.net",
              name: "Ada",
              read_at: "2026-12-30T12:00:04.000Z",
            },
          ],
        },
      }),
    );
    if (receipt?.type === "receipt") {
      expect(receipt.data.status).toBe("read");
      expect(receipt.data.message_ids).toEqual(["m1", "m2"]);
      expect(receipt.data.reads?.[0]?.name).toBe("Ada");
    }

    const media = {
      id: "media-1",
      kind: "video",
      mime_type: "video/mp4",
      file_name: "clip.mp4",
      size_bytes: 4096,
      width: 1280,
      height: 720,
      duration_ms: 4200,
      thumbnail_available: true,
    };
    const updated = parseRealtimeEvent(
      JSON.stringify({
        type: "message.updated",
        data: {
          message: {
            id: "m1",
            chat_id: "chat-1",
            direction: "outgoing",
            kind: "video",
            status: "sent",
            dispatch_uncertain: true,
            media,
            timestamp: "2026-12-30T12:00:05.000Z",
          },
        },
      }),
    );
    if (updated?.type === "message.updated") {
      expect(updated.data.message.status).toBe("sent");
      expect(updated.data.message.dispatch_uncertain).toBe(true);
      expect(updated.data.message.media).toMatchObject(media);
    }
  });
});
