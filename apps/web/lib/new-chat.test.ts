import { afterEach, describe, expect, it, vi } from "vitest";
import type { DirectoryContact } from "@ppipac/contracts";

import {
  DIRECTORY_DEBOUNCE_MS,
  RequestSequence,
  buildDirectStartPayload,
  createDebouncer,
  directoryContactSubtitle,
  groupDirectoryContacts,
  localUsernameForQuery,
  looksLikePhoneQuery,
  newChatErrorKey,
  normalizeDirectoryContact,
  normalizeDirectorySearchResponse,
  normalizeDirectStartResponse,
  normalizeNewChatQuery,
  querySmsE164,
  resolveContactAction,
} from "./new-chat";

function contact(overrides: Partial<DirectoryContact> = {}): DirectoryContact {
  return {
    source: "whatsapp",
    title: "Alice",
    remote_id: "420777123456@s.whatsapp.net",
    existing_chat: false,
    action: "create",
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("new chat pure helpers", () => {
  it("sequences requests and debounces keystrokes", () => {
    const sequence = new RequestSequence();
    const first = sequence.next();
    const second = sequence.next();
    expect(sequence.isCurrent(first)).toBe(false);
    expect(sequence.isCurrent(second)).toBe(true);
    sequence.invalidate();
    expect(sequence.isCurrent(second)).toBe(false);

    vi.useFakeTimers();
    const debouncer = createDebouncer(DIRECTORY_DEBOUNCE_MS);
    const calls: string[] = [];
    debouncer.schedule(() => calls.push("a"));
    vi.advanceTimersByTime(100);
    debouncer.schedule(() => calls.push("ab"));
    vi.advanceTimersByTime(DIRECTORY_DEBOUNCE_MS);
    expect(calls).toEqual(["ab"]);
  });

  it("normalizes queries, phone shapes and local usernames", () => {
    expect(normalizeNewChatQuery("  alice  ")).toBe("alice");
    expect(normalizeNewChatQuery("a".repeat(300))).toHaveLength(256);
    expect(looksLikePhoneQuery("+420 777 123 456")).toBe(true);
    expect(looksLikePhoneQuery("alice")).toBe(false);
    expect(querySmsE164("+420 777 123 456")).toBe("+420777123456");
    expect(querySmsE164("00420777123456")).toBe("+420777123456");
    expect(querySmsE164("+0123456789")).toBeNull();
    expect(querySmsE164("000123456789")).toBeNull();
    expect(querySmsE164("1234")).toBeNull();
    expect(querySmsE164("alice")).toBeNull();
    expect(localUsernameForQuery("@alice")).toBe("alice");
    expect(localUsernameForQuery("+420777123456")).toBeNull();
    expect(localUsernameForQuery("John Smith")).toBeNull();
  });

  it("maps errors by code and status without leaking provider copy", () => {
    expect(newChatErrorKey({ status: 400 })).toBe("newChat.errInvalid");
    expect(newChatErrorKey({ status: 401 })).toBe("newChat.errUnauthorized");
    expect(newChatErrorKey({ status: 404 })).toBe("newChat.errNotFound");
    expect(
      newChatErrorKey({ status: 404, code: "http_404" }, { context: "directory" }),
    ).toBe("newChat.errGeneric");
    expect(newChatErrorKey({ status: 422 })).toBe("newChat.errUnsupportedSource");
    expect(newChatErrorKey({ status: 423 })).toBe("newChat.errLocked");
    expect(newChatErrorKey({ status: 429 })).toBe("newChat.errRateLimited");
    expect(newChatErrorKey({ status: 502 })).toBe("newChat.errBridgeUnavailable");
    expect(newChatErrorKey({ code: "account_required" })).toBe(
      "newChat.errAccountRequired",
    );
    expect(newChatErrorKey({ code: "network_error" })).toBe("newChat.errOffline");
    expect(newChatErrorKey(new Error("provider secret text"))).toBe(
      "newChat.errGeneric",
    );
  });

  it("groups contacts by first-seen source and resolves actions", () => {
    const rows = [
      contact({ source: "telegram", title: "T", remote_id: "1" }),
      contact({ source: "whatsapp", title: "W", remote_id: "2" }),
      contact({ source: "telegram", title: "T2", remote_id: "3" }),
    ];
    expect(groupDirectoryContacts(rows).map((section) => section.source)).toEqual([
      "telegram",
      "whatsapp",
    ]);
    expect(resolveContactAction(contact({ action: "open", chat_id: "c" }))).toBe("open");
    expect(resolveContactAction(contact({ action: "open" }))).toBe("existing_only");
    expect(resolveContactAction(contact({ action: "existing_only" }))).toBe(
      "existing_only",
    );
    expect(resolveContactAction(contact({ action: "create", remote_id: undefined }))).toBe(
      "existing_only",
    );
  });

  it("builds direct-start payloads by source", () => {
    expect(buildDirectStartPayload(contact())).toEqual({
      source: "whatsapp",
      remote_id: "420777123456@s.whatsapp.net",
      title: "Alice",
    });
    expect(
      buildDirectStartPayload(
        contact({
          source: "instagram",
          remote_id: undefined,
          user_id: "pk",
          username: "ig",
        }),
      ),
    ).toEqual({
      source: "instagram",
      user_id: "pk",
      username: "ig",
      title: "Alice",
    });
    expect(
      buildDirectStartPayload(
        contact({ source: "sms", phone: "+420777123456", remote_id: undefined }),
      ),
    ).toEqual({ source: "sms", phone: "+420777123456", title: "Alice" });
    expect(buildDirectStartPayload(contact({ source: "sms", phone: undefined }))).toBeNull();
    expect(
      directoryContactSubtitle(contact({ username: "alice", phone: "+420777123456" })),
    ).toBe("@alice · +420777123456");
  });

  it("normalizes directory and direct-start responses defensively", () => {
    const response = normalizeDirectorySearchResponse({
      status: "ok",
      query: "alice",
      partial: true,
      contacts: [
        { source: "whatsapp", title: "Alice", action: "open", chat_id: "c1" },
        { source: "myspace", title: "Bad" },
        null,
      ],
    });
    expect(response?.partial).toBe(true);
    expect(response?.contacts).toHaveLength(1);
    const snapchat = normalizeDirectoryContact({
      source: "snapchat",
      title: "Snap Friend",
      remote_id: "snap-1",
      action: "create",
    });
    expect(snapchat?.source).toBe("snapchat");
    expect(resolveContactAction(snapchat!)).toBe("create");
    expect(normalizeDirectorySearchResponse({ contacts: "no" })).toBeNull();
    const started = normalizeDirectStartResponse({
      status: "ok",
      chat: { id: "chat-1", title: "Alice" },
      created: true,
    });
    expect(started).toMatchObject({ chat_id: "chat-1", created: true });
    expect(normalizeDirectStartResponse({ chat: null })).toBeNull();
  });
});
