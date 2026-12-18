import { afterAll, describe, expect, it, vi } from "vitest";

import { buildServer } from "../src/server.js";
import type { BridgeEventPayload } from "../src/types.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import { testConfig } from "./helpers.js";

/**
 * Group administration is a thin wrapper over Baileys. The interesting part is
 * the mapping: which socket call runs, with which JIDs, and whether the route
 * answers with the metadata WhatsApp reported back.
 */
const GROUP_JID = "120363041208266147@g.us";
const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-000000000021";

interface FakeSocket {
  ev: { on: (event: string, handler: (payload: unknown) => void) => void };
  user: { id: string };
  end: ReturnType<typeof vi.fn>;
  logout: ReturnType<typeof vi.fn>;
  groupMetadata: ReturnType<typeof vi.fn>;
  groupUpdateSubject: ReturnType<typeof vi.fn>;
  groupUpdateDescription: ReturnType<typeof vi.fn>;
  groupParticipantsUpdate: ReturnType<typeof vi.fn>;
  groupSettingUpdate: ReturnType<typeof vi.fn>;
  groupJoinApprovalMode: ReturnType<typeof vi.fn>;
  groupLeave: ReturnType<typeof vi.fn>;
}

const state = vi.hoisted(() => ({
  socket: undefined as FakeSocket | undefined,
  metadata: {
    id: "120363041208266147@g.us",
    subject: "Team",
    desc: "before",
    announce: false,
    restrict: false,
    joinApprovalMode: false,
    participants: [
      { id: "420792266256@s.whatsapp.net", isSuperAdmin: true },
      { id: "420735232768@s.whatsapp.net", isAdmin: false },
    ],
  } as Record<string, unknown>,
}));

vi.mock("baileys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("baileys")>();
  const makeWASocket = () => {
    const socket: FakeSocket = {
      ev: { on: () => {} },
      user: { id: "420792266256@s.whatsapp.net" },
      end: vi.fn(async () => {}),
      logout: vi.fn(async () => {}),
      groupMetadata: vi.fn(async () => ({ ...state.metadata })),
      groupUpdateSubject: vi.fn(async (_jid: string, subject: string) => {
        state.metadata.subject = subject;
      }),
      groupUpdateDescription: vi.fn(async (_jid: string, desc?: string) => {
        state.metadata.desc = desc ?? "";
      }),
      groupParticipantsUpdate: vi.fn(
        async (_jid: string, participants: string[], action: string) => {
          if (action === "add") {
            (state.metadata.participants as Array<Record<string, unknown>>).push({
              id: participants[0],
            });
          }
          return participants.map((jid) => ({ status: "200", jid }));
        },
      ),
      groupSettingUpdate: vi.fn(async (_jid: string, setting: string) => {
        if (setting === "announcement") state.metadata.announce = true;
        if (setting === "not_announcement") state.metadata.announce = false;
        if (setting === "locked") state.metadata.restrict = true;
        if (setting === "unlocked") state.metadata.restrict = false;
      }),
      groupJoinApprovalMode: vi.fn(async (_jid: string, mode: string) => {
        state.metadata.joinApprovalMode = mode === "on";
      }),
      groupLeave: vi.fn(async () => {}),
    };
    state.socket = socket;
    return socket;
  };
  return {
    ...actual,
    default: makeWASocket,
    makeWASocket,
    fetchLatestBaileysVersion: async () => ({
      version: [2, 3000, 0] as [number, number, number],
      isLatest: true,
    }),
  };
});

function context(events: BridgeEventPayload[]): SessionContext {
  return {
    userId: USER_ID,
    internalBaseUrl: "http://127.0.0.1:8080",
    config: testConfig(),
    logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    server: {
      getCreds: async () => null,
      saveCreds: async () => {},
      deleteCreds: async () => {},
      fetchMedia: async () => {
        throw new Error("not used");
      },
      uploadMedia: async () => {
        throw new Error("not used");
      },
      listMissingMedia: async () => [],
    } as unknown as SessionContext["server"],
    callbacks: {
      onQr: () => {},
      onPairingCode: () => {},
      onStatus: () => {},
      onEvent: (event) => events.push(event),
      onDisconnect: () => {},
    },
  };
}

const app = buildServer(testConfig());

afterAll(async () => {
  await app.close();
});

describe("group admin routes", () => {
  it("requires the bridge token", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/groups/subject`,
      payload: { group_id: GROUP_JID, subject: "x" },
    });
    expect(response.statusCode).toBe(401);
  });

  it("rejects malformed bodies", async () => {
    const cases: Array<[string, unknown]> = [
      ["/groups/subject", { group_id: GROUP_JID, subject: "" }],
      ["/groups/description", { group_id: GROUP_JID }],
      ["/groups/participants", { group_id: GROUP_JID, action: "kick", participants: [] }],
      ["/groups/participants", { group_id: GROUP_JID, action: "add", participants: [] }],
      ["/groups/settings", { group_id: GROUP_JID }],
      ["/groups/leave", {}],
    ];
    for (const [path, payload] of cases) {
      const response = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}${path}`,
        headers: { "x-bridge-token": TOKEN },
        payload,
      });
      expect(response.statusCode, `${path} ${JSON.stringify(payload)}`).toBe(400);
      expect(response.json().error.code).toBe("bad_request");
    }
  });

  it("has no session for these operations until one is started", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/groups/leave`,
      headers: { "x-bridge-token": TOKEN },
      payload: { group_id: GROUP_JID },
    });
    expect(response.statusCode).toBe(404);
  });
});

describe("baileys group admin mapping", () => {
  it("maps each request to the socket call and returns fresh metadata", async () => {
    const events: BridgeEventPayload[] = [];
    const session = new BaileysWhatsAppAdapter().createSession(context(events));
    await session.start();
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");

      const named = await session.updateGroupSubject({
        group_id: GROUP_JID,
        subject: "Renamed",
      });
      expect(socket.groupUpdateSubject).toHaveBeenCalledWith(GROUP_JID, "Renamed");
      expect(named.subject).toBe("Renamed");
      expect(named.remote_id).toBe(GROUP_JID);

      await session.updateGroupDescription({
        group_id: GROUP_JID,
        description: "new description",
      });
      expect(socket.groupUpdateDescription).toHaveBeenCalledWith(
        GROUP_JID,
        "new description",
      );

      const added = await session.updateGroupParticipants({
        group_id: GROUP_JID,
        participants: ["+1 555 000 0421"],
        action: "add",
      });
      // A bare phone number becomes the personal JID Baileys expects.
      expect(socket.groupParticipantsUpdate).toHaveBeenCalledWith(
        GROUP_JID,
        ["15550000421@s.whatsapp.net"],
        "add",
      );
      expect(
        added.participants?.some((entry) => entry.remote_id === "15550000421@s.whatsapp.net"),
      ).toBe(true);

      const promoted = await session.updateGroupParticipants({
        group_id: GROUP_JID,
        participants: ["420735232768@s.whatsapp.net"],
        action: "promote",
      });
      expect(socket.groupParticipantsUpdate).toHaveBeenLastCalledWith(
        GROUP_JID,
        ["420735232768@s.whatsapp.net"],
        "promote",
      );
      expect(promoted.remote_id).toBe(GROUP_JID);

      const announced = await session.updateGroupSettings({
        group_id: GROUP_JID,
        announcement: true,
        locked: true,
      });
      expect(socket.groupSettingUpdate).toHaveBeenCalledWith(GROUP_JID, "announcement");
      expect(socket.groupSettingUpdate).toHaveBeenCalledWith(GROUP_JID, "locked");
      expect(announced.announce).toBe(true);
      expect(announced.restrict).toBe(true);

      await session.updateGroupSettings({
        group_id: GROUP_JID,
        announcement: false,
        approval_required: true,
      });
      expect(socket.groupSettingUpdate).toHaveBeenCalledWith(
        GROUP_JID,
        "not_announcement",
      );
      expect(socket.groupJoinApprovalMode).toHaveBeenCalledWith(GROUP_JID, "on");

      await session.leaveGroup({ group_id: GROUP_JID });
      expect(socket.groupLeave).toHaveBeenCalledWith(GROUP_JID);
    } finally {
      await session.stop();
    }
  });

  it("maps not-a-group and not-a-participant leave errors honestly", async () => {
    const events: BridgeEventPayload[] = [];
    const session = new BaileysWhatsAppAdapter().createSession(context(events));
    await session.start();
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");

      // A personal JID is not a group; no socket call should be attempted.
      await expect(
        session.leaveGroup({ group_id: "15550000000@s.whatsapp.net" }),
      ).rejects.toThrow("This chat is not a WhatsApp group.");
      expect(socket.groupLeave).not.toHaveBeenCalledWith(
        "15550000000@s.whatsapp.net",
      );

      socket.groupLeave.mockRejectedValueOnce(new Error("not-authorized"));
      await expect(
        session.leaveGroup({ group_id: GROUP_JID }),
      ).rejects.toThrow("You are not a participant in this group.");

      socket.groupLeave.mockRejectedValueOnce(new Error("item-not-found"));
      await expect(
        session.leaveGroup({ group_id: GROUP_JID }),
      ).rejects.toThrow("This chat is not a WhatsApp group.");

      socket.groupLeave.mockRejectedValueOnce(new Error("unexpected boom"));
      await expect(
        session.leaveGroup({ group_id: GROUP_JID }),
      ).rejects.toThrow("WhatsApp refused to leave the group.");
    } finally {
      await session.stop();
    }
  });
});
