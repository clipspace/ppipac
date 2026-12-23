import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DIRECTORY_DEBOUNCE_MS,
  NEW_CHAT_QUERY_MAX_LENGTH,
  RequestSequence,
  SMS_PREFILL_MAX_LENGTH,
  buildDirectStartPayload,
  createDebouncer,
  deviceContactMatchesQuery,
  deviceContactToSmsContact,
  dedupeDirectoryContacts,
  directoryContactKey,
  directoryContactSubtitle,
  beginDirectorySearch,
  directorySearchDisplay,
  directorySearchFailed,
  directorySearchSucceeded,
  groupDirectoryContacts,
  initialDirectorySearchState,
  isAbortedRequest,
  localUsernameForQuery,
  looksLikePhoneQuery,
  mergeDirectoryContacts,
  newChatErrorKey,
  normalizeNewChatQuery,
  querySmsE164,
  resolveContactAction,
  sanitizeSmsPhonePrefill,
  settleDirectorySearch,
  smsNewPhoneParam,
} from "./new-chat";
import { smsPhoneToE164 } from "./phone";
import {
  normalizeDirectoryContact,
  normalizeDirectorySearchResponse,
  normalizeDirectStartResponse,
} from "./directory-normalize";
import type { DirectoryContact } from "./types";

function contact(
  overrides: Partial<DirectoryContact> = {},
): DirectoryContact {
  return {
    source: "whatsapp",
    title: "Alice",
    remote_id: "420777123456@s.whatsapp.net",
    ...overrides,
  };
}

describe("request sequencing and debounce", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("accepts only the newest request token", () => {
    const sequence = new RequestSequence();
    const first = sequence.next();
    const second = sequence.next();
    expect(sequence.isCurrent(first)).toBe(false);
    expect(sequence.isCurrent(second)).toBe(true);
    sequence.invalidate();
    expect(sequence.isCurrent(second)).toBe(false);
  });

  it("collapses rapid keystrokes into one trailing call and can cancel", () => {
    vi.useFakeTimers();
    const debouncer = createDebouncer(DIRECTORY_DEBOUNCE_MS);
    const calls: string[] = [];
    debouncer.schedule(() => calls.push("a"));
    vi.advanceTimersByTime(100);
    debouncer.schedule(() => calls.push("ab"));
    vi.advanceTimersByTime(DIRECTORY_DEBOUNCE_MS - 1);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual(["ab"]);

    debouncer.schedule(() => calls.push("canceled"));
    debouncer.cancel();
    vi.advanceTimersByTime(DIRECTORY_DEBOUNCE_MS * 2);
    expect(calls).toEqual(["ab"]);
  });

  it("recognizes aborted client requests", () => {
    expect(isAbortedRequest({ status: 0, code: "aborted" })).toBe(true);
    expect(isAbortedRequest({ name: "AbortError" })).toBe(true);
    expect(isAbortedRequest({ status: 0, code: "timeout" })).toBe(false);
    expect(isAbortedRequest(new Error("x"))).toBe(false);
  });
});

describe("phone detection and local usernames", () => {
  it("detects phone-shaped queries only", () => {
    expect(looksLikePhoneQuery("+420 777 123 456")).toBe(true);
    expect(looksLikePhoneQuery("(420) 777-123-456")).toBe(true);
    expect(looksLikePhoneQuery("777123456")).toBe(true);
    expect(looksLikePhoneQuery("777")).toBe(false);
    expect(looksLikePhoneQuery("alice")).toBe(false);
    expect(looksLikePhoneQuery("user1234")).toBe(false);
    expect(looksLikePhoneQuery("  ")).toBe(false);
  });

  it("normalizes phone queries with the picked region", () => {
    expect(querySmsE164("777 123 456", "CZ")).toBe("+420777123456");
    expect(querySmsE164("+420777123456", "US")).toBe("+420777123456");
    expect(querySmsE164("+420777", "CZ")).toBeNull();
    expect(querySmsE164("alice", "CZ")).toBeNull();
    // The shared helper re-exported through sms.ts keeps the same rule.
    expect(smsPhoneToE164("792 311 999", "CZ")).toBe("+420792311999");
  });

  it("trims and caps search queries to the server limit", () => {
    expect(NEW_CHAT_QUERY_MAX_LENGTH).toBe(256);
    expect(normalizeNewChatQuery("  alice  ")).toBe("alice");
    expect(normalizeNewChatQuery("a".repeat(300))).toHaveLength(256);
    expect(normalizeNewChatQuery(`  ${"b".repeat(256)}  `)).toBe(
      "b".repeat(256),
    );
  });

  it("sanitizes the SMS phone prefill and only forwards phone-shaped queries", () => {
    expect(SMS_PREFILL_MAX_LENGTH).toBeLessThanOrEqual(32);
    expect(sanitizeSmsPhonePrefill(" +420 777 123 456 ")).toBe(
      "+420 777 123 456",
    );
    expect(sanitizeSmsPhonePrefill(["+420777123456"])).toBe("+420777123456");
    expect(sanitizeSmsPhonePrefill("alice")).toBe("");
    expect(sanitizeSmsPhonePrefill("+420 777 123 456 <script>")).toBe("");
    expect(sanitizeSmsPhonePrefill("1".repeat(40))).toBe("");
    expect(sanitizeSmsPhonePrefill(null)).toBe("");
    expect(sanitizeSmsPhonePrefill(undefined)).toBe("");
    expect(smsNewPhoneParam("alice")).toBeNull();
    expect(smsNewPhoneParam("420777123456")).toBe("420777123456");
  });

  it("extracts a plain local username and strips a leading @", () => {
    expect(localUsernameForQuery("alice")).toBe("alice");
    expect(localUsernameForQuery("@alice")).toBe("alice");
    expect(localUsernameForQuery("John Smith")).toBeNull();
    expect(localUsernameForQuery("+420777123456")).toBeNull();
    expect(localUsernameForQuery("")).toBeNull();
  });
});

describe("stable directory keys and stale-while-refresh state", () => {
  it("keys a contact by source/account/durable identity and stays stable across title edits", () => {
    const first = contact({
      source: "whatsapp",
      account_id: "acc-1",
      remote_id: "420777123456@s.whatsapp.net",
      title: "Alice",
      username: "alice",
      phone: "+420777123456",
    });
    const renamed = contact({ ...first, title: "Alice Nováková" });
    const withExtraField = contact({ ...first, chat_id: "chat-1" });
    expect(directoryContactKey(first)).toBe(
      "whatsapp|acc-1|420777123456@s.whatsapp.net",
    );
    expect(directoryContactKey(renamed)).toBe(directoryContactKey(first));
    expect(directoryContactKey(withExtraField)).toBe("whatsapp|acc-1|chat-1");
    expect(directoryContactKey(contact({ source: "sms", remote_id: "+420777123456", title: "A" })))
      .not.toBe(directoryContactKey(contact({ source: "whatsapp", remote_id: "+420777123456", title: "A" })));
    expect(
      directoryContactKey(contact({ source: "telegram", remote_id: undefined, username: "alice", title: "A" })),
    ).not.toBe(
      directoryContactKey(contact({ source: "telegram", remote_id: undefined, username: "bob", title: "A" })),
    );
  });

  it("dedupes repeated directory rows while preserving first rank order", () => {
    const alice = contact({ source: "whatsapp", remote_id: "1@s.whatsapp.net", title: "Alice" });
    const bob = contact({ source: "whatsapp", remote_id: "2@s.whatsapp.net", title: "Bob" });
    const duplicate = { ...alice, title: "Alice duplicate" };
    expect(dedupeDirectoryContacts([alice, bob, duplicate])).toEqual([alice, bob]);
    expect(dedupeDirectoryContacts([alice, bob])).toEqual([alice, bob]);
  });

  it("keeps previous results while refreshing and replaces them on success", () => {
    const initial = initialDirectorySearchState();
    expect(initial.pending).toBe(true);
    expect(initial.response).toBeNull();

    const response = {
      query: "al",
      partial: false,
      contacts: [contact()],
    };
    const loaded = directorySearchSucceeded(initial, response, "al");
    expect(loaded.response).toBe(response);
    expect(loaded.responseQuery).toBe("al");
    expect(loaded.pending).toBe(false);

    const refreshing = beginDirectorySearch(loaded);
    expect(refreshing.response).toBe(response);
    expect(refreshing.pending).toBe(true);
    expect(refreshing.errorKey).toBeNull();

    const failed = directorySearchFailed(
      { ...refreshing, errorKey: "newChat.errGeneric" },
      "newChat.errOffline",
    );
    expect(failed.response).toBe(response);
    expect(failed.pending).toBe(false);
    expect(failed.errorKey).toBe("newChat.errOffline");

    const settled = settleDirectorySearch(failed);
    expect(settled.pending).toBe(false);
    expect(settled.response).toBe(response);

    expect(beginDirectorySearch(settled).errorKey).toBeNull();
    const inFlight = { ...settled, pending: true, errorKey: null };
    expect(beginDirectorySearch(inFlight)).toBe(inFlight);
  });

  it("gates stale labels, recent layout and device merge by responseQuery", () => {
    const response = { query: "al", partial: true, contacts: [contact()] };
    const loaded = directorySearchSucceeded(
      initialDirectorySearchState(),
      response,
      "al",
    );
    const current = directorySearchDisplay(loaded, "al");
    expect(current).toEqual({
      responseQuery: "al",
      current: true,
      settled: true,
      stale: false,
      resultsQuery: "al",
      showRecent: false,
      allowDeviceMerge: true,
    });

    // Typing a new query keeps old rows visible, but under the old header and
    // without merging address-book rows for the new term yet.
    const refreshing = beginDirectorySearch(loaded);
    const stale = directorySearchDisplay(refreshing, "ali");
    expect(stale).toEqual({
      responseQuery: "al",
      current: false,
      settled: false,
      stale: true,
      resultsQuery: "al",
      showRecent: false,
      allowDeviceMerge: false,
    });

    // Clearing the field must not relabel old hits as Recent.
    const cleared = directorySearchDisplay(refreshing, "");
    expect(cleared.resultsQuery).toBe("al");
    expect(cleared.showRecent).toBe(false);
    expect(cleared.current).toBe(false);
    expect(cleared.allowDeviceMerge).toBe(false);

    // The empty-query response is recent; typing again keeps Recent honestly.
    const recent = directorySearchSucceeded(
      initialDirectorySearchState(),
      { query: "", partial: false, contacts: [] },
      "",
    );
    const recentCurrent = directorySearchDisplay(recent, "");
    expect(recentCurrent.showRecent).toBe(true);
    expect(recentCurrent.resultsQuery).toBeNull();
    expect(recentCurrent.settled).toBe(true);
    const recentStale = directorySearchDisplay(
      beginDirectorySearch(recent),
      "al",
    );
    expect(recentStale.showRecent).toBe(true);
    expect(recentStale.resultsQuery).toBeNull();
    expect(recentStale.allowDeviceMerge).toBe(false);
    expect(recentStale.settled).toBe(false);

    // A fresh response switches labels/layout cleanly.
    const fresh = directorySearchSucceeded(
      beginDirectorySearch(loaded),
      { query: "ali", partial: false, contacts: [] },
      "ali",
    );
    const freshView = directorySearchDisplay(fresh, "ali");
    expect(freshView.resultsQuery).toBe("ali");
    expect(freshView.current).toBe(true);
    expect(freshView.settled).toBe(true);

    // No response yet: no stale label/layout, even while the first request loads.
    const empty = directorySearchDisplay(initialDirectorySearchState(), "al");
    expect(empty).toEqual({
      responseQuery: null,
      current: false,
      settled: false,
      stale: false,
      resultsQuery: null,
      showRecent: false,
      allowDeviceMerge: false,
    });
  });
});

describe("device contacts and SMS merge", () => {
  const contacts = [
    { name: "Alice Nováková", phoneDigits: "420777123456" },
    { name: "Bob", phoneDigits: "420608111222" },
    { name: "Short", phoneDigits: "123" },
  ];

  it("converts a device contact to an SMS create row", () => {
    expect(deviceContactToSmsContact(contacts[0]!, "CZ")).toEqual({
      source: "sms",
      remote_id: "+420777123456",
      phone: "+420777123456",
      title: "Alice Nováková",
      existing_chat: false,
      action: "create",
    });
    expect(deviceContactToSmsContact(contacts[2]!, "CZ")).toBeNull();
  });

  it("matches saved names and national/international phone forms", () => {
    expect(deviceContactMatchesQuery(contacts[0]!, "alice", "CZ")).toBe(true);
    expect(deviceContactMatchesQuery(contacts[0]!, "777123", "CZ")).toBe(true);
    expect(deviceContactMatchesQuery(contacts[0]!, "+420 777 123", "CZ")).toBe(
      true,
    );
    expect(deviceContactMatchesQuery(contacts[1]!, "alice", "CZ")).toBe(false);
  });

  it("merges local SMS rows and dedupes server SMS phones and the typed number", () => {
    const server = [
      contact({ source: "whatsapp", title: "Alice WA", phone: "+420777123456" }),
      contact({ source: "sms", title: "Bob", phone: "+420608111222" }),
    ];
    const merged = mergeDirectoryContacts({
      contacts: server,
      deviceContacts: contacts,
      query: "420",
      region: "CZ",
    });
    // Alice's SMS row is added even though WhatsApp has the same phone; Bob's
    // SMS row is dropped because the server already returned an SMS chat.
    expect(merged.map((row) => `${row.source}:${row.title}`)).toEqual([
      "whatsapp:Alice WA",
      "sms:Bob",
      "sms:Alice Nováková",
    ]);

    const withTyped = mergeDirectoryContacts({
      contacts: [],
      deviceContacts: contacts,
      query: "777123456",
      region: "CZ",
      smsE164: "+420777123456",
    });
    expect(withTyped).toEqual([]);
  });

  it("returns no local rows for an empty query and caps additions", () => {
    expect(
      mergeDirectoryContacts({
        contacts: [],
        deviceContacts: contacts,
        query: "",
        region: "CZ",
      }),
    ).toEqual([]);
    const many = Array.from({ length: 4 }, (_, index) => ({
      name: `A${index}`,
      phoneDigits: `42077712345${index}`,
    }));
    expect(
      mergeDirectoryContacts({
        contacts: [],
        deviceContacts: many,
        query: "420",
        region: "CZ",
        maxDeviceContacts: 2,
      }),
    ).toHaveLength(2);
  });
});

describe("grouping and actions", () => {
  it("groups by source preserving first source order and server rank within", () => {
    const sections = groupDirectoryContacts([
      contact({ source: "whatsapp", title: "Alice 1" }),
      contact({ source: "telegram", title: "Alice 2" }),
      contact({ source: "whatsapp", title: "Alice 3" }),
      contact({ source: "discord", title: "Alice 4" }),
    ]);
    expect(sections.map((section) => section.source)).toEqual([
      "whatsapp",
      "telegram",
      "discord",
    ]);
    expect(sections[0]?.contacts.map((row) => row.title)).toEqual([
      "Alice 1",
      "Alice 3",
    ]);
  });

  it("resolves open/create/existing_only with safe fallbacks", () => {
    expect(
      resolveContactAction(contact({ action: "open", chat_id: "c1" })),
    ).toBe("open");
    expect(resolveContactAction(contact({ action: "open" }))).toBe(
      "existing_only",
    );
    expect(
      resolveContactAction(contact({ action: "existing_only", source: "facebook" })),
    ).toBe("existing_only");
    expect(
      resolveContactAction(
        contact({ source: "facebook", username: "alice.fb" }),
      ),
    ).toBe("existing_only");
    expect(
      resolveContactAction(contact({ source: "telegram", username: "alice" })),
    ).toBe("create");
    expect(resolveContactAction(contact({ remote_id: undefined, title: "x" }))).toBe(
      "existing_only",
    );
  });

  it("builds subtitles from username and phone", () => {
    expect(
      directoryContactSubtitle(
        contact({ username: "alice", phone: "+420777123456" }),
      ),
    ).toBe("@alice · +420777123456");
    expect(
      directoryContactSubtitle(
        contact({ source: "sms", phone: undefined, remote_id: "+420777123456", username: undefined }),
      ),
    ).toBe("+420777123456");
    expect(
      directoryContactSubtitle(contact({ username: undefined, phone: undefined })),
    ).toBeNull();
  });
});

describe("direct start payloads", () => {
  it("uses phone only for SMS and ignores other identifiers", () => {
    expect(
      buildDirectStartPayload(
        contact({
          source: "sms",
          account_id: "acc-sms",
          title: "Alice",
          phone: "+420777123456",
        }),
      ),
    ).toEqual({
      source: "sms",
      account_id: "acc-sms",
      title: "Alice",
      phone: "+420777123456",
    });
    expect(
      buildDirectStartPayload(
        contact({
          source: "sms",
          remote_id: "+420777123456",
          user_id: "u-1",
          username: "alice",
          phone: "+420777123456",
        }),
      ),
    ).toEqual({ source: "sms", title: "Alice", phone: "+420777123456" });
    expect(
      buildDirectStartPayload(contact({ source: "sms", phone: undefined })),
    ).toBeNull();
    expect(
      buildDirectStartPayload(contact({ source: "sms", phone: "   " })),
    ).toBeNull();
  });

  it("prefers remote_id over phone for WhatsApp contacts", () => {
    expect(
      buildDirectStartPayload(
        contact({
          source: "whatsapp",
          account_id: "acc-1",
          title: "Alice",
          phone: "+420777123456",
          remote_id: "420777123456@s.whatsapp.net",
        }),
      ),
    ).toEqual({
      source: "whatsapp",
      account_id: "acc-1",
      title: "Alice",
      remote_id: "420777123456@s.whatsapp.net",
    });
  });

  it("sends Meta identity fields together without phone", () => {
    expect(
      buildDirectStartPayload(
        contact({
          source: "instagram",
          account_id: "ig-1",
          remote_id: "17841400001",
          user_id: "17841400001",
          username: "alice.ig",
          phone: "+420777123456",
        }),
      ),
    ).toEqual({
      source: "instagram",
      account_id: "ig-1",
      title: "Alice",
      remote_id: "17841400001",
      user_id: "17841400001",
      username: "alice.ig",
    });
    expect(
      buildDirectStartPayload(
        contact({
          source: "instagram",
          remote_id: undefined,
          user_id: "17841400001",
          username: "alice.ig",
          phone: "+420777123456",
        }),
      ),
    ).toEqual({
      source: "instagram",
      title: "Alice",
      user_id: "17841400001",
      username: "alice.ig",
    });
  });

  it("passes available identifiers for other bridges", () => {
    expect(
      buildDirectStartPayload(
        contact({ source: "telegram", remote_id: undefined, username: "alice_tg" }),
      ),
    ).toEqual({ source: "telegram", title: "Alice", username: "alice_tg" });
    expect(
      buildDirectStartPayload(
        contact({
          source: "discord",
          remote_id: "dm-channel-1",
          user_id: undefined,
          username: undefined,
        }),
      ),
    ).toEqual({ source: "discord", title: "Alice", remote_id: "dm-channel-1" });
  });

  it("falls back to phone only, and requires at least one identifier", () => {
    expect(
      buildDirectStartPayload(
        contact({
          source: "whatsapp",
          remote_id: undefined,
          user_id: undefined,
          username: undefined,
          phone: "+420777123456",
        }),
      ),
    ).toEqual({ source: "whatsapp", title: "Alice", phone: "+420777123456" });
    expect(
      buildDirectStartPayload(
        contact({
          source: "telegram",
          remote_id: undefined,
          user_id: undefined,
          username: undefined,
          phone: "+420777123456",
        }),
      ),
    ).toEqual({ source: "telegram", title: "Alice", phone: "+420777123456" });
    expect(
      buildDirectStartPayload(
        contact({
          remote_id: undefined,
          user_id: undefined,
          username: undefined,
          phone: undefined,
        }),
      ),
    ).toBeNull();
  });

  it("leaves existing-chat open routing unaffected", () => {
    expect(
      resolveContactAction(
        contact({
          action: "open",
          chat_id: "chat-1",
          phone: "+420777123456",
          remote_id: "420777123456@s.whatsapp.net",
        }),
      ),
    ).toBe("open");
    expect(
      resolveContactAction(
        contact({
          source: "instagram",
          action: "open",
          chat_id: "chat-ig",
          user_id: "17841400001",
          phone: "+420777123456",
        }),
      ),
    ).toBe("open");
  });
});

describe("error mapping", () => {
  it("maps server codes and statuses to localized keys", () => {
    const key = (status: number, code: string) =>
      newChatErrorKey({ status, code });
    expect(key(0, "network_error")).toBe("newChat.errOffline");
    expect(key(0, "timeout")).toBe("newChat.errOffline");
    expect(key(401, "unauthorized")).toBe("newChat.errUnauthorized");
    expect(key(403, "forbidden")).toBe("err.forbidden");
    expect(key(403, "other")).toBe("err.forbidden");
    expect(key(409, "conflict")).toBe("err.conflict");
    expect(key(423, "locked")).toBe("err.vaultLocked");
    expect(key(429, "rate_limited")).toBe("newChat.errRateLimited");
    expect(key(400, "account_required")).toBe("newChat.errAccountRequired");
    expect(key(404, "account_not_found")).toBe("newChat.errAccountNotFound");
    expect(key(422, "unsupported_source")).toBe("newChat.errUnsupportedSource");
    expect(key(502, "bridge_unavailable")).toBe("newChat.errBridgeUnavailable");
    expect(key(503, "internal_error")).toBe("newChat.errBridgeUnavailable");
    expect(key(400, "invalid_request")).toBe("newChat.errInvalid");
    expect(key(400, "bad_request")).toBe("newChat.errInvalid");
    expect(key(404, "not_found")).toBe("newChat.errNotFound");
    expect(key(500, "internal_error")).toBe("newChat.errGeneric");
    expect(newChatErrorKey(new Error("boom"))).toBe("newChat.errGeneric");
  });
});

describe("directory response normalization", () => {
  it("normalizes contacts, drops unknown sources and fills missing titles", () => {
    expect(
      normalizeDirectoryContact({
        source: "telegram",
        username: "alice_tg",
        action: "create",
      }),
    ).toEqual({
      source: "telegram",
      title: "alice_tg",
      username: "alice_tg",
      action: "create",
    });
    expect(normalizeDirectoryContact({ source: "myspace", title: "x" })).toBeNull();
    expect(normalizeDirectoryContact({ source: "whatsapp", title: "  " })).toBeNull();
  });

  it("normalizes search and start responses", () => {
    const search = normalizeDirectorySearchResponse({
      status: "ok",
      query: " alice ",
      partial: true,
      contacts: [
        { source: "whatsapp", title: "Alice", action: "open", chat_id: "c1" },
        { source: "bad", title: "Nope" },
      ],
    });
    expect(search).toEqual({
      query: "alice",
      partial: true,
      contacts: [
        {
          source: "whatsapp",
          title: "Alice",
          action: "open",
          chat_id: "c1",
        },
      ],
    });
    expect(normalizeDirectorySearchResponse({ status: "error" })).toBeNull();

    const start = normalizeDirectStartResponse({
      status: "ok",
      chat: {
        id: "chat-1",
        title: "Alice",
        source: "telegram",
        kind: "direct",
        unread_count: 0,
        archived: false,
        muted: false,
      },
      chat_id: "chat-1",
      created: true,
      needs_send: true,
    });
    expect(start?.chat_id).toBe("chat-1");
    expect(start?.created).toBe(true);
    expect(start?.needs_send).toBe(true);
    expect(start?.chat.source).toBe("telegram");
    expect(normalizeDirectStartResponse({ status: "ok" })).toBeNull();
  });
});
