import type {
  Chat,
  ChatMediaCounts,
  ChatMediaFilter,
  ChatMediaItem,
  ChatMediaPage,
  ChatParticipant,
} from "@ppipac/contracts";

import { api } from "@/lib/api";
import { formatPhone } from "@/lib/format";

export type GroupMemberAction = "promote" | "demote" | "remove";
export type GroupParticipantAction = "add" | GroupMemberAction;

export interface ChatGroupState {
  remote_id: string;
  subject: string | null;
  description: string | null;
  announce: boolean;
  locked: boolean;
  approval_required: boolean;
  participants: ChatParticipant[];
  viewer_admin?: ChatParticipant["admin"];
}

/** Only these booleans are ever sent; absent keys are left as they are. */
export interface ChatGroupSettingsPatch {
  announcement?: boolean;
  locked?: boolean;
  approval_required?: boolean;
}

export function digitsOnly(raw: string): string {
  return raw.replace(/\D/g, "");
}

function looksMasked(raw: string): boolean {
  return /[•*]/.test(raw) || /\bhidden\b/i.test(raw);
}

/**
 * A usable phone number from a contact/title/remote id. Rejects masked
 * placeholders, LIDs and message ids; keeps leading zeros and a country code.
 */
export function validPhone(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || looksMasked(trimmed)) return null;
  if (!/^\+?[\d\s().-]+$/.test(trimmed)) return null;
  const digits = digitsOnly(trimmed);
  return digits.length >= 6 && digits.length <= 18 ? trimmed : null;
}

/** Digits ready for wa.me / tel:, or null when there is no usable number. */
export function dialablePhone(value: string | null | undefined): string | null {
  const phone = validPhone(value);
  if (!phone) return null;
  const digits = digitsOnly(phone);
  return digits.length >= 6 ? digits : null;
}

export function groupSelfIds(
  phoneNumber: string | null | undefined,
): string[] {
  const digits = digitsOnly(phoneNumber ?? "");
  if (digits.length === 0) return [];
  return [`${digits}@s.whatsapp.net`, digits];
}

export function participantMatchesSelf(
  participant: ChatParticipant,
  selfIds: readonly string[],
): boolean {
  if (selfIds.length === 0) return false;
  const idDigits = digitsOnly(participant.id.split("@")[0] ?? "");
  const phoneDigits = participant.phone_number
    ? digitsOnly(participant.phone_number)
    : null;
  return selfIds.some((candidate) => {
    if (candidate === participant.id) return true;
    if (candidate === idDigits) return true;
    return phoneDigits !== null && candidate === phoneDigits;
  });
}

export function isGroupAdminRole(
  role: ChatParticipant["admin"] | null | undefined,
): boolean {
  return role === "admin" || role === "superadmin";
}

/** The stored role of the signed-in account, or null for an ordinary member. */
export function groupAdminRole(
  participants: readonly ChatParticipant[],
  selfIds: readonly string[],
): ChatParticipant["admin"] {
  if (selfIds.length === 0) return null;
  const self = participants.find((participant) =>
    participantMatchesSelf(participant, selfIds),
  );
  return self?.admin ?? null;
}

/**
 * The menu offered on one member row. The owner (superadmin) is never acted on
 * from here, and neither is the signed-in account itself.
 */
export function groupMemberActions(input: {
  participant: ChatParticipant;
  selfIds: readonly string[];
  selfRole: ChatParticipant["admin"];
}): GroupMemberAction[] {
  const { participant, selfIds, selfRole } = input;
  if (!isGroupAdminRole(selfRole)) return [];
  if (participantMatchesSelf(participant, selfIds)) return [];
  if (participant.admin === "superadmin") return [];
  return participant.admin === "admin"
    ? ["demote", "remove"]
    : ["promote", "remove"];
}

export function groupMemberActionLabel(action: GroupMemberAction): string {
  switch (action) {
    case "promote":
      return "Make admin";
    case "demote":
      return "Dismiss admin";
    case "remove":
      return "Remove";
  }
}

export function memberRoleLabel(
  admin: ChatParticipant["admin"] | null | undefined,
): string {
  if (admin === "superadmin") return "Super admin";
  if (admin) return "Group admin";
  return "Member";
}

export function memberPhone(participant: ChatParticipant): string | null {
  const phone = validPhone(participant.phone_number);
  return phone ? formatPhone(phone) : null;
}

export function memberDisplayName(participant: ChatParticipant): string {
  const name = participant.name?.trim();
  if (name) return name;
  const phone = validPhone(participant.phone_number);
  if (phone) return formatPhone(phone);
  // Never show a raw LID or masked placeholder as a person's name.
  if (!participant.id.includes("@") && validPhone(participant.id)) {
    return formatPhone(participant.id);
  }
  return "Member";
}

/** The peer's number for a direct chat, when the bridge or title exposed it. */
export function peerPhone(
  chat: Pick<Chat, "source" | "kind" | "title"> & {
    remote_id?: string | null;
  },
  participants: readonly ChatParticipant[],
  selfPhone?: string | null,
): string | null {
  const selfIds = groupSelfIds(selfPhone);
  const others = participants.filter(
    (participant) => !participantMatchesSelf(participant, selfIds),
  );
  const peer =
    others.find((participant) => validPhone(participant.phone_number)) ??
    (others.length === 1 ? others[0] : undefined);
  const candidates: Array<string | null | undefined> = [
    peer?.phone_number,
    chat.remote_id,
    chat.title,
  ];
  for (const candidate of candidates) {
    const phone = validPhone(candidate);
    if (phone) return phone;
  }
  return null;
}

export function whatsappCallPhone(
  chat: Pick<Chat, "source" | "kind" | "title"> & {
    remote_id?: string | null;
  },
  participants: readonly ChatParticipant[],
  selfPhone?: string | null,
): string | null {
  if (chat.source !== "whatsapp" || (chat.kind ?? "direct") !== "direct") {
    return null;
  }
  const phone = peerPhone(chat, participants, selfPhone);
  return dialablePhone(phone);
}

export function isNetworkContact(id: string): boolean {
  return id.includes("@");
}

type RuntimeApi = {
  chatGroup?: (chatId: string) => Promise<unknown>;
  updateGroupSubject?: (chatId: string, subject: string) => Promise<unknown>;
  updateGroupDescription?: (
    chatId: string,
    description: string,
  ) => Promise<unknown>;
  updateGroupParticipants?: (
    chatId: string,
    action: GroupParticipantAction,
    participants: string[],
  ) => Promise<unknown>;
  updateGroupSettings?: (
    chatId: string,
    settings: ChatGroupSettingsPatch,
  ) => Promise<unknown>;
  leaveGroup?: (chatId: string) => Promise<unknown>;
  chatMedia?: (
    chatId: string,
    options: { kind?: ChatMediaFilter; before?: string | null; limit?: number },
  ) => Promise<unknown>;
};

function runtimeApi(): RuntimeApi {
  return api as unknown as RuntimeApi;
}

function adminValue(value: unknown): ChatParticipant["admin"] {
  return value === "admin" || value === "superadmin" ? value : null;
}

/** Tolerates both the flat read response and the `{ chat, group }` mutation shape. */
export function normalizeGroupState(raw: unknown): ChatGroupState {
  const outer =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const nested =
    outer.group && typeof outer.group === "object"
      ? (outer.group as Record<string, unknown>)
      : outer;
  const participants = Array.isArray(nested.participants)
    ? (nested.participants as unknown[]).flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const row = entry as Record<string, unknown>;
        if (typeof row.id !== "string") return [];
        return [
          {
            id: row.id,
            name: typeof row.name === "string" ? row.name : null,
            phone_number:
              typeof row.phone_number === "string" ? row.phone_number : null,
            admin: adminValue(row.admin),
          } satisfies ChatParticipant,
        ];
      })
    : [];
  return {
    remote_id: typeof nested.remote_id === "string" ? nested.remote_id : "",
    subject: typeof nested.subject === "string" ? nested.subject : null,
    description:
      typeof nested.description === "string" ? nested.description : null,
    announce: nested.announce === true,
    locked: nested.locked === true,
    approval_required: nested.approval_required === true,
    participants,
    viewer_admin: adminValue(nested.viewer_admin),
  };
}

export function hasGroupApi(): boolean {
  const runtime = runtimeApi();
  return (
    typeof runtime.chatGroup === "function" &&
    typeof runtime.updateGroupSubject === "function" &&
    typeof runtime.updateGroupDescription === "function" &&
    typeof runtime.updateGroupParticipants === "function" &&
    typeof runtime.updateGroupSettings === "function" &&
    typeof runtime.leaveGroup === "function"
  );
}

export const groupApi = {
  async fetchGroup(chatId: string): Promise<ChatGroupState> {
    const runtime = runtimeApi();
    if (typeof runtime.chatGroup !== "function") {
      throw new Error("Group settings are not available on this server.");
    }
    return normalizeGroupState(await runtime.chatGroup.call(api, chatId));
  },
  async updateSubject(
    chatId: string,
    subject: string,
  ): Promise<ChatGroupState> {
    const runtime = runtimeApi();
    if (typeof runtime.updateGroupSubject !== "function") {
      throw new Error("Group settings are not available on this server.");
    }
    return normalizeGroupState(
      await runtime.updateGroupSubject.call(api, chatId, subject),
    );
  },
  async updateDescription(
    chatId: string,
    description: string,
  ): Promise<ChatGroupState> {
    const runtime = runtimeApi();
    if (typeof runtime.updateGroupDescription !== "function") {
      throw new Error("Group settings are not available on this server.");
    }
    return normalizeGroupState(
      await runtime.updateGroupDescription.call(api, chatId, description),
    );
  },
  async updateParticipants(
    chatId: string,
    action: GroupParticipantAction,
    participants: string[],
  ): Promise<ChatGroupState> {
    const runtime = runtimeApi();
    if (typeof runtime.updateGroupParticipants !== "function") {
      throw new Error("Group settings are not available on this server.");
    }
    return normalizeGroupState(
      await runtime.updateGroupParticipants.call(
        api,
        chatId,
        action,
        participants,
      ),
    );
  },
  async updateSettings(
    chatId: string,
    settings: ChatGroupSettingsPatch,
  ): Promise<ChatGroupState> {
    const runtime = runtimeApi();
    if (typeof runtime.updateGroupSettings !== "function") {
      throw new Error("Group settings are not available on this server.");
    }
    return normalizeGroupState(
      await runtime.updateGroupSettings.call(api, chatId, settings),
    );
  },
  async leave(chatId: string): Promise<void> {
    const runtime = runtimeApi();
    if (typeof runtime.leaveGroup !== "function") {
      throw new Error("Leaving groups is not available on this server.");
    }
    await runtime.leaveGroup.call(api, chatId);
  },
};

export const EMPTY_MEDIA_COUNTS: ChatMediaCounts = {
  all: 0,
  photo: 0,
  video: 0,
  sticker: 0,
  link: 0,
  file: 0,
  audio: 0,
};

export function hasChatMediaApi(): boolean {
  return typeof runtimeApi().chatMedia === "function";
}

/** Uses the server media endpoint when the web API exposes it (newer servers). */
export async function fetchChatMedia(
  chatId: string,
  options: { kind?: ChatMediaFilter; before?: string | null; limit?: number },
): Promise<ChatMediaPage> {
  const runtime = runtimeApi();
  if (typeof runtime.chatMedia !== "function") {
    throw new Error("The media endpoint is not available.");
  }
  const raw = await runtime.chatMedia.call(api, chatId, options);
  const record =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const items = Array.isArray(record.items)
    ? (record.items as ChatMediaItem[])
    : [];
  const rawCounts =
    record.counts && typeof record.counts === "object"
      ? (record.counts as Record<string, unknown>)
      : {};
  const counts: ChatMediaCounts = {
    all: typeof rawCounts.all === "number" ? rawCounts.all : items.length,
    photo: typeof rawCounts.photo === "number" ? rawCounts.photo : 0,
    video: typeof rawCounts.video === "number" ? rawCounts.video : 0,
    sticker: typeof rawCounts.sticker === "number" ? rawCounts.sticker : 0,
    link: typeof rawCounts.link === "number" ? rawCounts.link : 0,
    file: typeof rawCounts.file === "number" ? rawCounts.file : 0,
    audio: typeof rawCounts.audio === "number" ? rawCounts.audio : 0,
  };
  return {
    items,
    has_more: record.has_more === true,
    next_cursor:
      typeof record.next_cursor === "string" ? record.next_cursor : null,
    counts,
  };
}
