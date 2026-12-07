import { describe, expect, it } from "vitest";

import {
  accountForChat,
  applyLoginResult,
  applyPollVote,
  buildAccountCredentials,
  canCastPollVote,
  canClosePoll,
  canCreateNativePoll,
  canCreatePoll,
  canVoteInPoll,
  capabilitiesForChat,
  chatMatchesFilters,
  DEFAULT_SOURCES,
  EMPTY_LOGIN_FLOW,
  expiryIso,
  fieldsForMode,
  groupReactions,
  loginAcceptsInput,
  loginErrorText,
  loginRequestFor,
  normalizeAccount,
  normalizeChat,
  normalizeCredentialFields,
  normalizeMessage,
  normalizePoll,
  normalizeSources,
  pollFromResponse,
  pollExpiryLabel,
  pollIsOpen,
  pollPercent,
  pollTotals,
  pollVoteCount,
  requiresRiskAcknowledgement,
  selectedPollOptions,
  SOURCE_META,
  sourceLabel,
  supportsInteractiveLogin,
  supportsUserMode,
  threadReplies,
  toggleReaction,
  validatePollDraft,
  waveformBars,
} from "./beta";
import type { BetaChat, BetaMessage, Poll } from "./types";

const CAPS = SOURCE_META.telegram.capabilities;

function poll(overrides: Partial<Poll> = {}): Poll {
  return {
    id: "p1",
    question: "Lunch?",
    options: [
      { id: "a", text: "Pizza" },
      { id: "b", text: "Soup" },
    ],
    multiple: false,
    anonymous: false,
    expires_at: null,
    closed: false,
    native: false,
    votes: [],
    totals: [],
    ...overrides,
  };
}

function chat(overrides: Partial<BetaChat> = {}): BetaChat {
  return {
    id: "c1",
    title: "Ada",
    kind: "direct",
    avatar_url: null,
    last_message_at: null,
    unread_count: 0,
    archived: false,
    muted: false,
    source: "telegram",
    last_message_preview: null,
    account_id: "acc1",
    ...overrides,
  };
}

function message(overrides: Partial<BetaMessage> = {}): BetaMessage {
  return {
    id: "m1",
    chat_id: "c1",
    sender_id: "u1",
    direction: "incoming",
    kind: "text",
    text: "hello",
    media: null,
    timestamp: "2026-01-01T10:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "sent",
    raw_metadata: null,
    ...overrides,
  };
}

describe("source metadata and gating", () => {
  it("ships all seven beta sources with fallback metadata", () => {
    expect(DEFAULT_SOURCES).toHaveLength(7);
    expect(sourceLabel("instagram")).toBe("Instagram");
    expect(sourceLabel("local")).toBe("ppipac");
  });

  it("keeps the server-local lobby text-only", () => {
    const caps = capabilitiesForChat(
      chat({ source: "local", account_id: null, kind: "group" }),
      [],
    );
    expect(caps.text).toBe(true);
    expect(caps.media).toBe(false);
    expect(caps.attachments).toBe(false);
    expect(caps.local_polls).toBe(false);
    expect(caps.reactions).toBe(false);
    expect(caps.read_receipts).toBe(false);
    expect(caps.edits).toBe(false);
    expect(caps.deletes).toBe(false);
    expect(canCreatePoll(caps)).toBe(false);
  });

  it("mirrors receipts and text actions in a 1:1 ppipac room", () => {
    const caps = capabilitiesForChat(
      chat({ source: "local", account_id: null, kind: "direct" }),
      [],
    );
    expect(caps.text).toBe(true);
    expect(caps.read_receipts).toBe(true);
    expect(caps.edits).toBe(true);
    expect(caps.deletes).toBe(true);
    expect(caps.reactions).toBe(true);
    // Still text-only: the server refuses media, replies and polls.
    expect(caps.media).toBe(false);
    expect(caps.attachments).toBe(false);
    expect(caps.replies).toBe(false);
    expect(canCreatePoll(caps)).toBe(false);
  });

  it("prefers the account capability set over the source default", () => {
    const account = normalizeAccount({
      id: "acc1",
      source: "telegram",
      display_name: "Work bot",
      status: "connected",
      capabilities: { ...CAPS, native_polls: false, local_polls: true },
    });
    expect(account).not.toBeNull();
    const caps = capabilitiesForChat(chat(), account ? [account] : [], DEFAULT_SOURCES);
    expect(caps.native_polls).toBe(false);
    expect(caps.local_polls).toBe(true);
    expect(canCreatePoll(caps)).toBe(true);
  });

  it("keeps WhatsApp chats without an account on WhatsApp capabilities", () => {
    const caps = capabilitiesForChat(
      chat({ source: "whatsapp", account_id: null }),
      [],
    );
    expect(caps.native_polls).toBe(true);
    expect(caps.threads).toBe(false);
  });

  it("does not offer poll creation where a source has no poll support", () => {
    const slack = SOURCE_META.slack.capabilities;
    expect(canCreatePoll(slack)).toBe(true); // local polls are always available
    const noPolls = { ...slack, local_polls: false, native_polls: false };
    expect(canCreatePoll(noPolls)).toBe(false);
  });

  it("finds the account attached to a chat", () => {
    const account = normalizeAccount({
      id: "acc1",
      source: "telegram",
      display_name: "Work",
      status: "connected",
    });
    expect(accountForChat(chat(), account ? [account] : [])?.id).toBe("acc1");
    expect(accountForChat(chat({ account_id: null }), account ? [account] : [])).toBeNull();
  });

  it("only creates native polls when a bridge account owns the chat", () => {
    const account = normalizeAccount({
      id: "acc1",
      source: "telegram",
      display_name: "Work",
      status: "connected",
    });
    expect(canCreateNativePoll(CAPS, account)).toBe(true);
    expect(canCreateNativePoll(CAPS, null)).toBe(false);
    expect(canCreateNativePoll({ ...CAPS, native_polls: false }, account)).toBe(false);
  });
});

describe("normalisation", () => {
  it("accepts snake_case and camelCase account fields", () => {
    const account = normalizeAccount({
      id: "a1",
      source: "matrix",
      displayName: "Matrix",
      status: "error",
      lastError: "bad token",
    });
    expect(account?.source).toBe("matrix");
    expect(account?.display_name).toBe("Matrix");
    expect(account?.status).toBe("error");
    expect(account?.last_error).toBe("bad token");
  });

  it("normalises polls from options, totals and votes", () => {
    const parsed = normalizePoll({
      id: "p1",
      question: "Pick",
      options: [{ id: "a", text: "One" }, { id: "b", text: "Two" }],
      multiple: true,
      votes: [{ option_id: "a", voter_id: "u1", voter_name: "Ada" }],
      totals: { a: 1, b: 0 },
    });
    expect(parsed?.multiple).toBe(true);
    expect(parsed?.votes[0]?.voter_name).toBe("Ada");
    expect(parsed?.totals).toEqual([
      { option_id: "a", count: 1 },
      { option_id: "b", count: 0 },
    ]);
  });

  it("falls back to the source when a chat has no source", () => {
    expect(normalizeChat({ id: "c1", title: "Old" })?.source).toBe("local");
  });

  it("reads poll, thread and transcript from messages", () => {
    const parsed = normalizeMessage({
      id: "m1",
      chat_id: "c1",
      poll: { question: "Q", options: ["Yes", "No"] },
      thread_id: "root",
      raw_metadata: { transcript: "hello there", ephemeral: true },
    });
    expect(parsed?.poll?.question).toBe("Q");
    expect(parsed?.thread_id).toBe("root");
    expect(parsed?.transcript).toBe("hello there");
    expect(parsed?.ephemeral).toBe(true);
  });

  it("merges server sources over the local fallback", () => {
    const sources = normalizeSources({
      sources: [
        {
          id: "telegram",
          label: "Telegram (work)",
          capabilities: { native_polls: false },
          credential_fields: [{ name: "bot_token", type: "password" }],
        },
      ],
    });
    const telegram = sources.find((source) => source.id === "telegram");
    expect(telegram?.label).toBe("Telegram (work)");
    expect(telegram?.capabilities.native_polls).toBe(false);
    expect(telegram?.capabilities.text).toBe(true);
    expect(sources).toHaveLength(7);
  });

  it("masks secret fields from the server's kind/secret metadata", () => {
    const fields = normalizeCredentialFields([
      {
        name: "bot_token",
        label: "Bot token",
        kind: "secret",
        secret: true,
        required: true,
        help: "From @BotFather",
      },
      { name: "homeserver_url", label: "Homeserver", kind: "url", required: true },
      { name: "app_secret", label: "App secret", kind: "secret", required: false },
    ]);
    expect(fields.map((field) => field.type)).toEqual(["password", "url", "password"]);
    expect(fields[0]?.help).toBe("From @BotFather");
    expect(fields[2]?.required).toBe(false);
  });

  it("accepts a bare poll or a wrapped poll response", () => {
    expect(pollFromResponse(poll())?.id).toBe("p1");
    expect(pollFromResponse({ message: { id: "m1" }, poll: poll() })?.id).toBe("p1");
    expect(pollFromResponse({ id: "m1", chat_id: "c1" })).toBeNull();
  });
});

describe("poll helpers", () => {
  it("counts totals from votes when totals are missing", () => {
    const p = poll({
      votes: [
        { option_id: "a", voter_id: "u1", at: "2026-01-01T10:00:00Z" },
        { option_id: "a", voter_id: "u2", at: "2026-01-01T10:01:00Z" },
        { option_id: "b", voter_id: "u3", at: "2026-01-01T10:02:00Z" },
      ],
    });
    expect(pollTotals(p).map((total) => total.count)).toEqual([2, 1]);
    expect(pollVoteCount(p)).toBe(3);
    expect(pollPercent(2, 3)).toBe(67);
  });

  it("lets a local poll be voted, replaced and closed", () => {
    const p = poll();
    expect(canVoteInPoll(p, CAPS)).toBe(true);
    const voted = applyPollVote(p, ["a"], { id: "u1", name: "Ada" });
    expect(selectedPollOptions(voted, "u1")).toEqual(["a"]);
    const changed = applyPollVote(voted, ["b"], { id: "u1", name: "Ada" });
    expect(selectedPollOptions(changed, "u1")).toEqual(["b"]);
    expect(canClosePoll(p, CAPS, true)).toBe(true);
    expect(canClosePoll(p, CAPS, false)).toBe(false);
  });

  it("keeps only one option for a single-choice poll", () => {
    const p = poll({ multiple: false });
    const voted = applyPollVote(p, ["a", "b"], { id: "u1" });
    expect(selectedPollOptions(voted, "u1")).toHaveLength(1);
  });

  it("never offers voting on a native poll", () => {
    const p = poll({ native: true });
    expect(canVoteInPoll(p, CAPS)).toBe(false);
    expect(canCastPollVote(p, CAPS, "u1")).toBe(false);
  });

  it("does not offer a second vote after the server has recorded one", () => {
    const p = poll();
    expect(canCastPollVote(p, CAPS, "u1")).toBe(true);
    const voted = applyPollVote(p, ["a"], { id: "u1", name: "Ada" });
    expect(canCastPollVote(voted, CAPS, "u1")).toBe(false);
    expect(canCastPollVote(voted, CAPS, "u2")).toBe(true);
  });

  it("honours expiry and closed flags", () => {
    const now = Date.parse("2026-01-01T12:00:00Z");
    const expired = poll({ expires_at: "2026-01-01T11:00:00Z" });
    expect(pollIsOpen(expired, now)).toBe(false);
    expect(canVoteInPoll(expired, CAPS, now)).toBe(false);
    expect(pollExpiryLabel(expired, now)).toBe("Expired");
    expect(pollIsOpen(poll({ closed: true }), now)).toBe(false);
  });

  it("builds an ISO expiry from a preset", () => {
    const now = Date.parse("2026-01-01T12:00:00Z");
    expect(expiryIso("none", now)).toBeNull();
    expect(expiryIso("1h", now)).toBe("2026-01-01T13:00:00.000Z");
  });

  it("validates question, option count and duplicates", () => {
    expect(
      validatePollDraft({
        question: "Q",
        options: ["A", "B"],
        multiple: false,
        anonymous: false,
        expires: "none",
      }).ok,
    ).toBe(true);
    expect(
      validatePollDraft({
        question: "",
        options: ["A", "B"],
        multiple: false,
        anonymous: false,
        expires: "none",
      }).ok,
    ).toBe(false);
    expect(
      validatePollDraft({
        question: "Q",
        options: ["A", "a"],
        multiple: false,
        anonymous: false,
        expires: "none",
      }).ok,
    ).toBe(false);
    expect(
      validatePollDraft({
        question: "Q",
        options: ["one"],
        multiple: false,
        anonymous: false,
        expires: "none",
      }).ok,
    ).toBe(false);
  });
});

describe("threads and reactions", () => {
  it("collects loaded thread replies oldest first", () => {
    const root = message({ id: "root" });
    const later = message({
      id: "r2",
      thread_id: "root",
      timestamp: "2026-01-01T10:02:00.000Z",
    });
    const earlier = message({
      id: "r1",
      thread_id: "root",
      timestamp: "2026-01-01T10:01:00.000Z",
    });
    expect(threadReplies([later, root, earlier], "root").map((entry) => entry.id)).toEqual([
      "r1",
      "r2",
    ]);
  });

  it("only collects replies that belong to the requested thread", () => {
    const root = message({ id: "root" });
    const reply = message({ id: "r1", thread_id: "root" });
    const otherThread = message({ id: "r2", thread_id: "other" });
    expect(threadReplies([root, reply, otherThread], "root").map((entry) => entry.id)).toEqual([
      "r1",
    ]);
  });

  it("toggles a reaction for one user only", () => {
    const first = toggleReaction([], "👍", "u1");
    expect(first).toHaveLength(1);
    expect(toggleReaction(first, "👍", "u1")).toHaveLength(0);
    const both = toggleReaction(first, "👍", "u2");
    expect(groupReactions(both, "u1")[0]?.count).toBe(2);
    expect(groupReactions(both, "u1")[0]?.mine).toBe(true);
  });

  it("filters chats by source and account", () => {
    expect(
      chatMatchesFilters(chat(), { source: "telegram", accountId: "acc1" }),
    ).toBe(true);
    expect(
      chatMatchesFilters(chat(), { source: "slack", accountId: "all" }),
    ).toBe(false);
    expect(
      chatMatchesFilters(chat({ account_id: null }), {
        source: "all",
        accountId: "acc1",
      }),
    ).toBe(false);
  });

  it("derives a stable waveform from a media id", () => {
    expect(waveformBars("media-1", 8)).toEqual(waveformBars("media-1", 8));
    expect(waveformBars("media-1", 8)).toHaveLength(8);
    expect(Math.min(...waveformBars("media-2", 8))).toBeGreaterThanOrEqual(0.18);
  });
});

describe("sign-in modes", () => {
  it("filters the Telegram fallback to the selected mode", () => {
    const telegram = DEFAULT_SOURCES.find((source) => source.id === "telegram")!;
    const fields = telegram.credential_fields;
    expect(fieldsForMode(fields, "bot").map((field) => field.name)).toEqual([
      "bot_token",
    ]);
    expect(fieldsForMode(fields, "user").map((field) => field.name)).toEqual([
      "phone",
      "api_id",
      "api_hash",
    ]);
  });

  it("keeps shared Matrix fields and drops the synthetic mode field", () => {
    const matrix = DEFAULT_SOURCES.find((source) => source.id === "matrix")!;
    const fields = matrix.credential_fields;
    expect(fieldsForMode(fields, "bot").map((field) => field.name)).toEqual([
      "homeserver_url",
      "access_token",
      "user_id",
    ]);
    expect(fieldsForMode(fields, "user").map((field) => field.name)).toEqual([
      "homeserver_url",
      "username",
      "password",
    ]);
  });

  it("sends mode plus only the selected mode's values", () => {
    const telegram = DEFAULT_SOURCES.find((source) => source.id === "telegram")!;
    expect(
      buildAccountCredentials(
        telegram.credential_fields,
        { bot_token: " 123:abc ", phone: "ignored" },
        "bot",
      ),
    ).toEqual({ bot_token: "123:abc", mode: "bot" });
    expect(
      buildAccountCredentials(
        telegram.credential_fields,
        { phone: " +420123456789 ", api_id: " 123 ", api_hash: " hash " },
        "user",
      ),
    ).toEqual({
      phone: "+420123456789",
      api_id: "123",
      api_hash: "hash",
      mode: "user",
    });
  });

  it("marks sources without user mode and self-bot risks", () => {
    const telegram = DEFAULT_SOURCES.find((source) => source.id === "telegram")!;
    const discord = DEFAULT_SOURCES.find((source) => source.id === "discord")!;
    const instagram = DEFAULT_SOURCES.find(
      (source) => source.id === "instagram",
    )!;
    const facebook = DEFAULT_SOURCES.find((source) => source.id === "facebook")!;
    expect(supportsUserMode(telegram.credential_fields)).toBe(true);
    expect(supportsUserMode(instagram.credential_fields)).toBe(true);
    expect(supportsUserMode(facebook.credential_fields)).toBe(false);
    expect(fieldsForMode(instagram.credential_fields, "user").map((f) => f.name)).toEqual([
      "username",
      "password",
    ]);
    expect(requiresRiskAcknowledgement("discord", "user")).toBe(true);
    expect(requiresRiskAcknowledgement("instagram", "user")).toBe(true);
    expect(requiresRiskAcknowledgement("discord", "bot")).toBe(false);
    expect(requiresRiskAcknowledgement("telegram", "user")).toBe(false);
    expect(discord.credential_fields.some((field) => field.when === "user")).toBe(
      true,
    );
    expect(supportsInteractiveLogin("instagram")).toBe(true);
    expect(supportsInteractiveLogin("facebook")).toBe(false);
  });

  it("keeps the server's when tag when normalizing fields", () => {
    const [userField, botField, sharedField] = normalizeCredentialFields([
      { name: "phone", label: "Phone", when: "user" },
      { name: "bot_token", label: "Token", when: "bot" },
      { name: "homeserver_url", label: "URL" },
    ]);
    expect(userField?.when).toBe("user");
    expect(botField?.when).toBe("bot");
    expect(sharedField?.when).toBeNull();
  });
});

describe("interactive login", () => {
  it("walks code_sent -> password_required -> connected", () => {
    const sent = applyLoginResult(EMPTY_LOGIN_FLOW, {
      state: "code_sent",
      detail: "Code sent",
    });
    expect(sent.phase).toBe("code");
    expect(sent.error).toBeNull();
    const password = applyLoginResult(sent, {
      state: "password_required",
      detail: "Two-step is on",
    });
    expect(password.phase).toBe("password");
    const done = applyLoginResult(password, { state: "connected", detail: null });
    expect(done.phase).toBe("connected");
  });

  it("keeps the code step after a rejected code", () => {
    const next = applyLoginResult(
      { phase: "code", detail: null, error: null },
      { state: "code_invalid", detail: "That code was not accepted." },
    );
    expect(next.phase).toBe("code");
    expect(next.error).toMatch(/not accepted/i);
  });

  it("builds a body only for the step that accepts input", () => {
    expect(loginAcceptsInput({ phase: "code", detail: null, error: null })).toBe(
      true,
    );
    expect(
      loginRequestFor({ phase: "code", detail: null, error: null }, " 123 ", ""),
    ).toEqual({ code: "123" });
    expect(
      loginRequestFor({ phase: "code", detail: null, error: null }, "  ", ""),
    ).toBeNull();
    expect(
      loginRequestFor(
        { phase: "password", detail: null, error: null },
        "123",
        "hunter2",
      ),
    ).toEqual({ password: "hunter2" });
    expect(loginRequestFor(EMPTY_LOGIN_FLOW, "123", "hunter2")).toBeNull();
  });

  it("turns 409 login_not_supported into a readable sentence", () => {
    const message = loginErrorText("login_not_supported", 409, "login_not_supported");
    expect(message).toContain("no login code");
    expect(message).not.toContain("login_not_supported");
    expect(loginErrorText("other", 409, "conflict")).toBe("conflict");
    expect(loginErrorText("other", 500, "boom")).toBeNull();
  });
});
