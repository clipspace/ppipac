import { describe, expect, it } from "vitest";

import {
  accountForChat,
  accountStatusLabel,
  accountsForSource,
  applyLoginResult,
  applyPollVote,
  applyQrResult,
  buildAccountCredentials,
  canCastPollVote,
  canClosePoll,
  canCreateNativePoll,
  canCreatePoll,
  canCreatePollInChat,
  canVoteInPoll,
  capabilitiesForChat,
  chatMatchesFilters,
  credentialFields,
  DEFAULT_SOURCES,
  EMPTY_LOGIN_FLOW,
  expiryIso,
  firstMissingCredential,
  formatMediaSize,
  groupReactions,
  loginAcceptsInput,
  loginErrorText,
  loginFailureNote,
  loginFormFields,
  loginPanelFor,
  loginPhaseFor,
  loginRequestFor,
  loginWaitsForCaptcha,
  isUnavailableViewOnceStub,
  mediaUnavailableText,
  messageMissingMedia,
  mergePollTotals,
  mergePollUpdate,
  normalizeAccount,
  normalizeChat,
  normalizeCredentialFields,
  normalizeLoginMethod,
  normalizeMessage,
  normalizePoll,
  normalizeSources,
  pollFromResponse,
  pollExpiryLabel,
  pollIsOpen,
  pollStateRules,
  pollKind,
  pollPercent,
  pollCreationReadOnly,
  pollTotals,
  pollVoteCount,
  qrAcceptsScan,
  qrPhaseFor,
  qrSecondsLeft,
  reconnectNeedsLogin,
  signInModeFor,
  sourceFromRouteParam,
  startedQrFlow,
  selectedPollOptions,
  SOURCE_META,
  sourceLabel,
  supportsInteractiveLogin,
  supportsNativePollVoting,
  supportsQrLogin,
  threadReplies,
  toggleReaction,
  validatePollDraft,
  votersForOption,
  waveformBars,
  type AccountLoginFlow,
  type AccountQrFlow,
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
  it("ships all nine beta sources with fallback metadata", () => {
    expect(DEFAULT_SOURCES).toHaveLength(9);
    expect(sourceLabel("instagram")).toBe("Instagram");
    expect(sourceLabel("snapchat")).toBe("Snapchat");
    expect(sourceLabel("sms")).toBe("SMS");
    expect(sourceLabel("local")).toBe("ppipac");
  });

  it("matches the Snapchat contract capabilities", () => {
    const snapchat = SOURCE_META.snapchat.capabilities;
    expect(snapchat).toMatchObject({
      text: true,
      media: true,
      replies: true,
      attachments: false,
      reactions: false,
      edits: false,
      native_polls: false,
      local_polls: false,
      read_receipts: false,
      typing: false,
      presence: false,
      private_reply: false,
      pin: false,
    });
    const caps = capabilitiesForChat(
      chat({ source: "snapchat", account_id: null }),
      [],
    );
    expect(caps).toEqual(snapchat);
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
    expect(caps.typing).toBe(false);
    expect(canCreatePoll(caps)).toBe(false);
  });

  it("mirrors receipts, typing and photos in a 1:1 ppipac room", () => {
    const caps = capabilitiesForChat(
      chat({ source: "local", account_id: null, kind: "direct" }),
      [],
    );
    expect(caps.text).toBe(true);
    expect(caps.read_receipts).toBe(true);
    expect(caps.edits).toBe(true);
    expect(caps.deletes).toBe(true);
    expect(caps.reactions).toBe(true);
    expect(caps.typing).toBe(true);
    expect(caps.media).toBe(true);
    expect(caps.attachments).toBe(true);
    // Replies and polls still do not fan out from a local room.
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

  it("keeps SMS text-only and account-free", () => {
    const caps = capabilitiesForChat(
      chat({ source: "sms", account_id: null, kind: "direct" }),
      [],
    );
    expect(caps.text).toBe(true);
    // No read reports from SMS; the chat screen still marks it read locally.
    expect(caps.read_receipts).toBe(false);
    expect(caps.media).toBe(false);
    expect(caps.attachments).toBe(false);
    expect(caps.reactions).toBe(false);
    expect(caps.replies).toBe(false);
    expect(caps.edits).toBe(false);
    expect(caps.deletes).toBe(false);
    expect(caps.native_polls).toBe(false);
    expect(caps.local_polls).toBe(false);
    expect(caps.typing).toBe(false);
    expect(caps.mentions).toBe(false);
    // No bridge account: the phone gateway is not an account row.
    expect(accountsForSource([], "sms")).toEqual([]);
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
    // An account whose network cannot create polls is gated even when it can
    // read/vote in them.
    expect(
      canCreateNativePoll({ ...CAPS, native_poll_create: false }, account),
    ).toBe(false);
  });

  it("accepts the reconnecting account status without collapsing it to disconnected", () => {
    const account = normalizeAccount({
      id: "acc-reconnect",
      source: "telegram",
      display_name: "Telegram",
      status: "reconnecting",
      updated_at: "2026-12-30T10:00:00.000Z",
    });
    expect(account?.status).toBe("reconnecting");
    expect(accountStatusLabel(account?.status ?? "disconnected")).toBe(
      "Reconnecting…",
    );
  });

  it("defaults new capability fields to true for older servers", () => {
    const legacy = normalizeAccount({
      id: "acc1",
      source: "telegram",
      display_name: "Work",
      status: "connected",
      capabilities: { native_polls: true, local_polls: false },
    });
    expect(legacy?.capabilities.native_poll_create).toBe(true);
    expect(legacy?.capabilities.media_captions).toBe(true);
    const explicit = normalizeAccount({
      id: "acc2",
      source: "instagram",
      display_name: "IG",
      status: "connected",
      capabilities: {
        native_polls: true,
        native_poll_create: false,
        local_polls: false,
        media_captions: false,
      },
    });
    expect(explicit?.capabilities.native_poll_create).toBe(false);
    expect(explicit?.capabilities.media_captions).toBe(false);
  });

  it("matches Instagram user-session capabilities and gates poll creation", () => {
    const ig = SOURCE_META.instagram.capabilities;
    expect(ig.native_polls).toBe(true);
    expect(ig.native_poll_create).toBe(false);
    expect(ig.local_polls).toBe(false);
    expect(ig.media_captions).toBe(false);
    expect(canCreatePoll(ig)).toBe(false);
    expect(pollKind(ig)).toBeNull();
    expect(pollCreationReadOnly(ig)).toBe(true);
    expect(pollKind(SOURCE_META.whatsapp.capabilities)).toBe("native");
    expect(pollKind({ ...CAPS, native_polls: false, local_polls: true })).toBe(
      "local",
    );
    const account = normalizeAccount({
      id: "ig1",
      source: "instagram",
      display_name: "IG",
      status: "connected",
      capabilities: ig,
    });
    expect(canCreatePollInChat(ig, account, false)).toBe(false);
    expect(canCreatePollInChat(ig, null, undefined)).toBe(false);
    expect(canCreatePollInChat(SOURCE_META.whatsapp.capabilities, account, true)).toBe(
      true,
    );
    expect(
      canCreatePollInChat(
        { ...CAPS, native_polls: true, native_poll_create: true, local_polls: false },
        account,
        false,
      ),
    ).toBe(false);
    expect(
      canCreatePollInChat(
        { ...CAPS, native_polls: true, native_poll_create: true, local_polls: false },
        account,
        true,
      ),
    ).toBe(true);
    // Local ppipac polls stay creatable regardless of account/native state.
    expect(
      canCreatePollInChat(
        { ...CAPS, native_polls: false, local_polls: true },
        null,
        false,
      ),
    ).toBe(true);
    // Legacy account-less WhatsApp: the server's chat.native_polls=true
    // (connected session) or the older-server WhatsApp fallback allows it.
    const whatsappNative = {
      ...SOURCE_META.whatsapp.capabilities,
      local_polls: false,
    };
    expect(canCreatePollInChat(whatsappNative, null, true)).toBe(true);
    expect(
      canCreatePollInChat(whatsappNative, null, undefined, "whatsapp"),
    ).toBe(true);
    // Non-WhatsApp legacy chats without an account never get native creation
    // when chat.native_polls is absent/false.
    expect(canCreatePollInChat(whatsappNative, null, undefined, "telegram")).toBe(
      false,
    );
    expect(canCreatePollInChat(whatsappNative, null, false, "whatsapp")).toBe(
      false,
    );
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

  it("parses who voted for what and keeps it on an anonymous poll", () => {
    const parsed = normalizePoll({
      id: "p1",
      question: "Pick",
      options: [{ id: "a", text: "One" }, { id: "b", text: "Two" }],
      native: true,
      anonymous: false,
      voters: [
        { id: "u1@s.whatsapp.net", name: "Ada", options: ["a", "gone"] },
        { id: "u2@s.whatsapp.net", options: ["b"] },
      ],
      totals: [{ option_id: "a", count: 1 }, { option_id: "b", count: 1 }],
    });
    expect(parsed?.voters).toEqual([
      { id: "u1@s.whatsapp.net", name: "Ada", options: ["a"] },
      { id: "u2@s.whatsapp.net", name: undefined, options: ["b"] },
    ]);
    expect(votersForOption(parsed!, "a").map((voter) => voter.name)).toEqual(["Ada"]);
    // The anonymous flag is data only: voters the bridge sent are still shown.
    const anonymous = { ...parsed!, anonymous: true };
    expect(votersForOption(anonymous, "a").map((voter) => voter.name)).toEqual(["Ada"]);
  });

  it("keeps voters on screen when an update reports none", () => {
    const current = poll({
      native: true,
      voters: [{ id: "u1", name: "Ada", options: ["a"] }],
      totals: [{ option_id: "a", count: 1 }],
    });
    const incoming = poll({
      native: true,
      voters: [],
      totals: [{ option_id: "a", count: 1 }],
    });
    expect(mergePollUpdate(current, incoming).voters).toEqual(current.voters);
    // An anonymous update keeps the voters it carries instead of blanking them.
    const anonymous = poll({
      native: true,
      anonymous: true,
      voters: [{ id: "u1", name: "Ada", options: ["a"] }],
      totals: [
        { option_id: "a", count: 1 },
        { option_id: "b", count: 0 },
      ],
    });
    const mergedAnonymous = mergePollUpdate(current, anonymous);
    expect(mergedAnonymous.voters).toEqual(anonymous.voters);
    expect(mergedAnonymous.anonymous).toBe(true);
    // A complete anonymous snapshot with no voter list keeps the known names.
    expect(
      mergePollUpdate(current, {
        ...incoming,
        anonymous: true,
        totals: [
          { option_id: "a", count: 1 },
          { option_id: "b", count: 0 },
        ],
      }).voters,
    ).toEqual(current.voters);
  });

  it("keeps counts, names and partial state when an incoming update saw no ballots", () => {
    const current = poll({
      native: true,
      counts_partial: true,
      voters: [{ id: "u1", name: "Ada", options: ["a"] }],
      totals: [
        { option_id: "a", count: 3 },
        { option_id: "b", count: 2 },
      ],
    });
    const blind = poll({
      native: true,
      counts_partial: true,
      voters: [],
      totals: [
        { option_id: "a", count: 0 },
        { option_id: "b", count: 0 },
      ],
    });
    const merged = mergePollUpdate(current, blind);
    expect(merged.totals.map((total) => total.count)).toEqual([3, 2]);
    expect(merged.voters).toEqual(current.voters);
    expect(merged.counts_partial).toBe(true);

    // A blank incoming name keeps the resolved one already on screen.
    const unnamed = poll({
      native: true,
      counts_partial: true,
      voters: [{ id: "u1", name: "  ", options: ["a"] }],
      totals: [
        { option_id: "a", count: 4 },
        { option_id: "b", count: 2 },
      ],
    });
    expect(mergePollUpdate(current, unnamed).voters?.[0]?.name).toBe("Ada");
  });

  it("never lets a partial nonzero update regress counts or drop known voters", () => {
    const current = poll({
      native: true,
      voters: [
        { id: "u1", name: "Ada", options: ["a"] },
        { id: "u2", options: ["b"] },
      ],
      totals: [
        { option_id: "a", count: 5 },
        { option_id: "b", count: 4 },
      ],
    });
    const partial = poll({
      native: true,
      counts_partial: true,
      voters: [{ id: "u3", options: ["a"] }, { id: "u1", options: ["b"] }],
      totals: [
        { option_id: "a", count: 2 },
        { option_id: "b", count: 1 },
      ],
    });
    const merged = mergePollUpdate(current, partial);
    expect(merged.totals.map((total) => total.count)).toEqual([5, 4]);
    expect(merged.counts_partial).toBe(true);
    expect(merged.voters?.map((voter) => voter.id)).toEqual(["u1", "u2", "u3"]);
    expect(merged.voters?.find((voter) => voter.id === "u1")).toEqual({
      id: "u1",
      name: "Ada",
      options: ["b"],
    });

    // A complete snapshot may still lower the tally and remove a voter.
    const complete = poll({
      native: true,
      voters: [{ id: "u1", options: ["a"] }],
      totals: [
        { option_id: "a", count: 1 },
        { option_id: "b", count: 0 },
      ],
    });
    const lowered = mergePollUpdate(current, complete);
    expect(lowered.totals.map((total) => total.count)).toEqual([1, 0]);
    expect(lowered.voters?.map((voter) => voter.id)).toEqual(["u1"]);
    expect(lowered.counts_partial).toBe(false);

    // An anonymous partial update still keeps and unions the known voters.
    expect(
      mergePollUpdate(current, { ...partial, anonymous: true }).voters?.map(
        (voter) => voter.id,
      ),
    ).toEqual(["u1", "u2", "u3"]);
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
    expect(sources).toHaveLength(9);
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

  it("counts a native poll from the network, not from the one local ballot", () => {
    const p = poll({
      native: true,
      votes: [
        { option_id: "a", voter_id: "u1", at: "2026-01-01T10:00:00Z" },
      ],
      totals: [
        { option_id: "a", count: 5 },
        { option_id: "b", count: 3 },
      ],
    });
    expect(pollVoteCount(p)).toBe(8);
    expect(mergePollTotals(p).map((total) => total.count)).toEqual([5, 3]);
  });

  it("folds a poll update into the poll on screen without losing the ballot", () => {
    const current = poll({
      native: true,
      votes: [
        { option_id: "a", voter_id: "u1", at: "2026-01-01T10:00:00Z" },
      ],
      totals: [
        { option_id: "a", count: 1 },
        { option_id: "b", count: 0 },
      ],
    });
    // The bridge's update is anonymous: full totals, no local ballot.
    const incoming = poll({
      native: true,
      votes: [],
      totals: [
        { option_id: "a", count: 4 },
        { option_id: "b", count: 2 },
      ],
    });
    const merged = mergePollUpdate(current, incoming);
    expect(merged.totals.map((total) => total.count)).toEqual([4, 2]);
    expect(selectedPollOptions(merged, "u1")).toEqual(["a"]);
    // A local poll update is the whole poll, ballot included.
    const local = poll({ votes: [] });
    expect(mergePollUpdate(poll(), local)).toBe(local);
  });

  it("lets a local poll be voted, replaced and closed", () => {
    const p = poll();
    expect(canVoteInPoll(p, CAPS, "telegram")).toBe(true);
    const voted = applyPollVote(p, ["a"], { id: "u1", name: "Ada" });
    expect(selectedPollOptions(voted, "u1")).toEqual(["a"]);
    const changed = applyPollVote(voted, ["b"], { id: "u1", name: "Ada" });
    expect(selectedPollOptions(changed, "u1")).toEqual(["b"]);
    expect(canClosePoll(p, CAPS, true)).toBe(true);
    expect(canClosePoll(p, CAPS, false)).toBe(false);
  });

  it("offers Close only where the source can close a poll", () => {
    const p = poll({ native: true });
    // WhatsApp/Instagram user/Discord native polls cannot be closed early;
    // Slack native polls are disabled while bridge-created ones can close.
    for (const source of ["whatsapp", "instagram", "discord", "slack"] as const) {
      expect(
        canClosePoll(
          p,
          SOURCE_META[source].capabilities,
          true,
          undefined,
          source,
        ),
        source,
      ).toBe(false);
    }
    // Matrix and Telegram bot native polls can be closed by their author.
    expect(
      canClosePoll(p, SOURCE_META.matrix.capabilities, true, undefined, "matrix"),
    ).toBe(true);
    expect(
      canClosePoll(p, SOURCE_META.matrix.capabilities, false, undefined, "matrix"),
    ).toBe(false);
    expect(
      canClosePoll(
        p,
        SOURCE_META.telegram.capabilities,
        true,
        undefined,
        "telegram",
      ),
    ).toBe(true);
    // A Telegram user session cannot create/close native polls.
    expect(
      canClosePoll(
        p,
        { ...SOURCE_META.telegram.capabilities, native_poll_create: false },
        true,
        undefined,
        "telegram",
      ),
    ).toBe(false);
    expect(
      canClosePoll(
        p,
        {
          ...SOURCE_META.telegram.capabilities,
          native_poll_close: false,
        } as typeof CAPS,
        true,
        undefined,
        "telegram",
      ),
    ).toBe(false);
    // Local ppipac polls still close where local_polls is advertised.
    expect(
      canClosePoll(poll(), SOURCE_META.whatsapp.capabilities, true, undefined, "whatsapp"),
    ).toBe(true);
    expect(
      canClosePoll(poll(), { ...CAPS, local_polls: false }, true, undefined, "telegram"),
    ).toBe(false);
  });

  it("keeps a stale WhatsApp native poll open regardless of closed/expiry", () => {
    const now = Date.parse("2026-01-01T12:00:00Z");
    const stale = poll({
      native: true,
      closed: true,
      expires_at: "2026-01-01T11:00:00Z",
    });
    const whatsapp = SOURCE_META.whatsapp.capabilities;
    expect(pollStateRules(stale, "whatsapp", whatsapp)).toEqual({
      honoursClosed: false,
      honoursExpiry: false,
      canCloseNative: false,
    });
    expect(pollIsOpen(stale, now, "whatsapp", whatsapp)).toBe(true);
    expect(canVoteInPoll(stale, whatsapp, "whatsapp", now)).toBe(true);
    expect(canCastPollVote(stale, whatsapp, "u1", "whatsapp", now)).toBe(true);
    expect(canClosePoll(stale, whatsapp, true, now, "whatsapp")).toBe(false);
    expect(pollExpiryLabel(stale, now, "whatsapp", whatsapp)).toBe("No expiry");
  });

  it("honours provider closed/expiry for Instagram, Discord and Telegram", () => {
    const now = Date.parse("2026-01-01T12:00:00Z");
    const expired = poll({ native: true, expires_at: "2026-01-01T11:00:00Z" });
    const closed = poll({ native: true, closed: true });
    expect(
      pollIsOpen(closed, now, "instagram", SOURCE_META.instagram.capabilities),
    ).toBe(false);
    expect(
      pollIsOpen(expired, now, "discord", SOURCE_META.discord.capabilities),
    ).toBe(false);
    expect(
      pollIsOpen(closed, now, "telegram", SOURCE_META.telegram.capabilities),
    ).toBe(false);
    // Matrix has no expiry but does honour closed.
    expect(
      pollIsOpen(closed, now, "matrix", SOURCE_META.matrix.capabilities),
    ).toBe(false);
    expect(
      pollIsOpen(expired, now, "matrix", SOURCE_META.matrix.capabilities),
    ).toBe(true);
  });

  it("keeps only one option for a single-choice poll", () => {
    const p = poll({ multiple: false });
    const voted = applyPollVote(p, ["a", "b"], { id: "u1" });
    expect(selectedPollOptions(voted, "u1")).toHaveLength(1);
  });

  it("votes a native WhatsApp poll through the bridge", () => {
    const p = poll({ native: true });
    const whatsapp = SOURCE_META.whatsapp.capabilities;
    expect(supportsNativePollVoting("whatsapp")).toBe(true);
    expect(canVoteInPoll(p, whatsapp, "whatsapp")).toBe(true);
    expect(canCastPollVote(p, whatsapp, "u1", "whatsapp")).toBe(true);
    // One ballot per user still holds on a native poll; a later ballot is a
    // replacement, so voting stays offered.
    const voted = applyPollVote(p, ["a"], { id: "u1", name: "Ada" });
    expect(canCastPollVote(voted, whatsapp, "u1", "whatsapp")).toBe(true);
    expect(selectedPollOptions(voted, "u1")).toEqual(["a"]);
    const moved = applyPollVote(voted, ["b"], { id: "u1", name: "Ada" });
    expect(selectedPollOptions(moved, "u1")).toEqual(["b"]);
    // An empty ballot takes the vote back.
    const cancelled = applyPollVote(moved, [], { id: "u1", name: "Ada" });
    expect(selectedPollOptions(cancelled, "u1")).toEqual([]);
    expect(canCastPollVote(voted, whatsapp, "u2", "whatsapp")).toBe(true);
  });

  it("keeps a native poll read-only where the capabilities cannot vote", () => {
    const p = poll({ native: true });
    // Mirrors the server's vote gate: WhatsApp (account or legacy session) and
    // account-backed Instagram user sessions only. Telegram, Discord and Matrix
    // advertise native_polls for display but have no vote transport (409).
    expect(supportsNativePollVoting("whatsapp")).toBe(true);
    expect(supportsNativePollVoting("whatsapp", undefined, false)).toBe(true);
    expect(canVoteInPoll(p, SOURCE_META.whatsapp.capabilities, "whatsapp")).toBe(
      true,
    );
    expect(supportsNativePollVoting("telegram")).toBe(false);
    for (const source of ["telegram", "discord", "matrix"] as const) {
      const caps = SOURCE_META[source].capabilities;
      expect(supportsNativePollVoting(source, caps), source).toBe(false);
      expect(supportsNativePollVoting(source, caps, true), source).toBe(false);
      expect(canVoteInPoll(p, caps, source), source).toBe(false);
      expect(canVoteInPoll(p, caps, source, undefined, true), source).toBe(false);
      expect(canCastPollVote(p, caps, "u1", source, undefined, true), source).toBe(
        false,
      );
    }
    const instagram = SOURCE_META.instagram.capabilities;
    const igAccount = { id: "ig1" };
    expect(supportsNativePollVoting("instagram", instagram)).toBe(false);
    expect(supportsNativePollVoting("instagram", instagram, igAccount)).toBe(true);
    expect(
      canVoteInPoll(p, instagram, "instagram", undefined, igAccount),
    ).toBe(true);
    expect(
      canCastPollVote(p, instagram, "u1", "instagram", undefined, igAccount),
    ).toBe(true);
    // Without an owning account the server refuses the Instagram vote.
    expect(canVoteInPoll(p, instagram, "instagram")).toBe(false);
    expect(canCastPollVote(p, instagram, "u1", "instagram")).toBe(false);
    // A native poll on a source without the capability is closed too.
    expect(
      canVoteInPoll(
        p,
        { ...SOURCE_META.whatsapp.capabilities, native_polls: false },
        "whatsapp",
      ),
    ).toBe(false);
    expect(canVoteInPoll(p, { ...CAPS, native_polls: false }, "telegram")).toBe(
      false,
    );
    expect(canCastPollVote(p, { ...CAPS, native_polls: false }, "u1", "telegram")).toBe(
      false,
    );
  });

  it("lets a recorded vote be changed or taken back", () => {
    const p = poll();
    expect(canCastPollVote(p, CAPS, "u1", "telegram")).toBe(true);
    const voted = applyPollVote(p, ["a"], { id: "u1", name: "Ada" });
    // The server replaces the ballot; a past vote is not a lock.
    expect(canCastPollVote(voted, CAPS, "u1", "telegram")).toBe(true);
    expect(canCastPollVote(voted, CAPS, "u2", "telegram")).toBe(true);
  });

  it("honours expiry and closed flags", () => {
    const now = Date.parse("2026-01-01T12:00:00Z");
    const expired = poll({ expires_at: "2026-01-01T11:00:00Z" });
    expect(pollIsOpen(expired, now)).toBe(false);
    expect(canVoteInPoll(expired, CAPS, "telegram", now)).toBe(false);
    expect(pollExpiryLabel(expired, now)).toBe("Expired");
    expect(pollIsOpen(poll({ closed: true }), now)).toBe(false);
  });

  it("carries the partial-tally flag and treats an absent flag as complete", () => {
    const partial = normalizePoll({
      id: "p1",
      question: "Lunch?",
      options: [{ id: "a", text: "Pizza" }, { id: "b", text: "Soup" }],
      native: true,
      counts_partial: true,
      totals: [{ option_id: "a", count: 2 }],
    });
    expect(partial?.counts_partial).toBe(true);
    expect(normalizePoll({
      id: "p1",
      question: "Lunch?",
      options: [{ id: "a", text: "Pizza" }, { id: "b", text: "Soup" }],
      native: true,
    })?.counts_partial).toBe(false);
  });

  it("groups every named voter under the option they chose for the votes sheet", () => {
    const p = poll({
      native: true,
      voters: [
        { id: "u1", name: "Ada", options: ["a"] },
        { id: "u2", name: "Bob", options: ["a"] },
        { id: "u3", name: "Cy", options: ["b"] },
        { id: "u4", name: "Dee", options: ["a", "gone"] },
      ],
    });
    expect(votersForOption(p, "a").map((voter) => voter.name)).toEqual([
      "Ada",
      "Bob",
      "Dee",
    ]);
    expect(votersForOption(p, "b").map((voter) => voter.name)).toEqual(["Cy"]);
    // An anonymous poll still exposes the voters the bridge supplied.
    expect(
      votersForOption({ ...p, anonymous: true }, "a").map((voter) => voter.name),
    ).toEqual(["Ada", "Bob", "Dee"]);
  });

  it("keeps nameless voters when falling back to vote records", () => {
    const p = poll({
      anonymous: true,
      votes: [
        {
          option_id: "a",
          voter_id: "u1",
          voter_name: "Ada",
          at: "2026-01-01T10:00:00Z",
        },
        {
          option_id: "a",
          voter_id: "u2",
          at: "2026-01-01T10:01:00Z",
        },
        {
          option_id: "a",
          voter_id: "u3",
          voter_name: "  ",
          at: "2026-01-01T10:02:00Z",
        },
      ],
    });
    expect(votersForOption(p, "a")).toEqual([
      { id: "u1", name: "Ada", options: ["a"] },
      { id: "u2", name: undefined, options: ["a"] },
      { id: "u3", name: undefined, options: ["a"] },
    ]);
  });

  it("shows real bridge totals instead of dashes once any vote was seen", () => {
    const p = poll({
      native: true,
      counts_partial: true,
      totals: [
        { option_id: "a", count: 5 },
        { option_id: "b", count: 6 },
      ],
    });
    expect(pollTotals(p).map((total) => total.count)).toEqual([5, 6]);
    expect(pollVoteCount(p)).toBe(11);
  });

  it("shows anonymous totals and the voters the bridge supplied", () => {
    const p = poll({
      anonymous: true,
      native: true,
      votes: [],
      voters: [
        { id: "u1", name: "Ada", options: ["a"] },
        { id: "u2", options: ["b"] },
      ],
      totals: [
        { option_id: "a", count: 3 },
        { option_id: "b", count: 1 },
      ],
    });
    expect(pollTotals(p).map((total) => total.count)).toEqual([3, 1]);
    expect(pollVoteCount(p)).toBe(4);
    expect(votersForOption(p, "a")).toEqual([
      { id: "u1", name: "Ada", options: ["a"] },
    ]);
    expect(votersForOption(p, "b")).toEqual([
      { id: "u2", options: ["b"] },
    ]);
    // No voters seen still yields an empty list, not a crash.
    expect(votersForOption(poll({ anonymous: true }), "a")).toEqual([]);
    // The same poll with names still yields totals for everybody.
    expect(pollTotals(poll({
      votes: [
        { option_id: "a", voter_id: "u1", voter_name: "Ada", at: "2026-01-01T10:00:00Z" },
      ],
    })).map((total) => total.count)).toEqual([1, 0]);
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

  it("removes a stored variant when toggled with its variation-selector form", () => {
    const storedNoVs = [
      { emoji: "❤", sender_id: "u1", timestamp: "2026-12-01T10:00:00.000Z" },
    ];
    expect(toggleReaction(storedNoVs, "❤️", "u1")).toEqual([]);

    const storedCanonical = [
      { emoji: "❤️", sender_id: "u1", timestamp: "2026-12-01T10:00:00.000Z" },
    ];
    expect(toggleReaction(storedCanonical, "❤", "u1")).toEqual([]);
  });

  it("removes the exact stored skin-tone variant and keeps other tones separate", () => {
    const storedToned = [
      { emoji: "💅🏽", sender_id: "u1", timestamp: "2026-12-01T10:00:00.000Z" },
    ];
    expect(toggleReaction(storedToned, "💅🏽", "u1")).toEqual([]);
    // Tapping the untoned emoji replaces the tone rather than removing it.
    expect(
      toggleReaction(storedToned, "💅", "u1", "2026-12-01T10:02:00.000Z"),
    ).toEqual([
      { emoji: "💅", sender_id: "u1", timestamp: "2026-12-01T10:02:00.000Z" },
    ]);
    expect(toggleReaction(storedToned, "🔥", "u1")).toEqual([
      { emoji: "🔥", sender_id: "u1", timestamp: expect.any(String) },
    ]);
  });

  it("adds canonical and toned reactions when they are new or replacing another", () => {
    const mine = [
      { emoji: "❤", sender_id: "u2", timestamp: "2026-12-01T10:00:00.000Z" },
    ];
    const added = toggleReaction(mine, "❤️", "u1", "2026-12-01T10:01:00.000Z");
    expect(added).toContainEqual({
      emoji: "❤️",
      sender_id: "u1",
      timestamp: "2026-12-01T10:01:00.000Z",
    });

    const replacing = toggleReaction(
      added,
      "💅🏽",
      "u1",
      "2026-12-01T10:02:00.000Z",
    );
    expect(replacing).toEqual([
      mine[0],
      { emoji: "💅🏽", sender_id: "u1", timestamp: "2026-12-01T10:02:00.000Z" },
    ]);
  });

  it("groups legacy emoji variants into one chip with the right readers", () => {
    const groups = groupReactions(
      [
        { emoji: "❤", sender_id: "u1", timestamp: "2026-12-01T10:00:00.000Z" },
        { emoji: "❤️", sender_id: "u2", timestamp: "2026-12-01T10:01:00.000Z" },
        { emoji: "❤", sender_id: "u3", timestamp: "2026-12-01T10:02:00.000Z" },
      ],
      "u1",
      { u1: "Ada", u2: "Bob", u3: "Cy" },
    );
    expect(groups).toEqual([
      { emoji: "❤", count: 3, mine: true, names: ["Ada", "Bob", "Cy"] },
    ]);
  });

  it("keeps different skin tones in separate groups with matching counts and names", () => {
    const groups = groupReactions(
      [
        { emoji: "👍", sender_id: "u1", timestamp: "2026-12-01T10:00:00.000Z" },
        { emoji: "👍🏽", sender_id: "u2", timestamp: "2026-12-01T10:01:00.000Z" },
        { emoji: "👍🏽", sender_id: "u3", timestamp: "2026-12-01T10:02:00.000Z" },
        { emoji: "🔥", sender_id: "u4", timestamp: "2026-12-01T10:03:00.000Z" },
      ],
      "u2",
      { u1: "Ada", u2: "Bob", u3: "Cy" },
    );
    expect(groups).toEqual([
      { emoji: "👍", count: 1, mine: false, names: ["Ada"] },
      { emoji: "👍🏽", count: 2, mine: true, names: ["Bob", "Cy"] },
      { emoji: "🔥", count: 1, mine: false, names: [] },
    ]);
    // Toggling the toned chip removes only that user's stored toned variant.
    const others = [
      { emoji: "👍", sender_id: "u1", timestamp: "2026-12-01T10:00:00.000Z" },
      { emoji: "👍🏽", sender_id: "u2", timestamp: "2026-12-01T10:01:00.000Z" },
    ];
    expect(toggleReaction(others, "👍🏽", "u2")).toEqual([others[0]]);
    expect(toggleReaction(others, "👍", "u2")).toEqual([
      others[0],
      { emoji: "👍", sender_id: "u2", timestamp: expect.any(String) },
    ]);
  });

  it("replaces a user's reaction and collapses stale duplicates", () => {
    const thumbs = toggleReaction([], "👍", "u1");
    const fire = toggleReaction(thumbs, "🔥", "u1");
    expect(fire).toHaveLength(1);
    expect(fire[0]).toMatchObject({ emoji: "🔥", sender_id: "u1" });

    // A cached message written before one-per-person may still hold two rows;
    // keep the newest so the row shows a single chip and a count of people.
    const groups = groupReactions(
      [
        { emoji: "👍", sender_id: "u1", timestamp: "2026-12-01T10:00:00.000Z" },
        { emoji: "🔥", sender_id: "u1", timestamp: "2026-12-01T10:01:00.000Z" },
      ],
      "u1",
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ emoji: "🔥", count: 1, mine: true });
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

describe("connections", () => {
  it("offers every credential field per source, never a legacy mode field", () => {
    const names = (id: (typeof DEFAULT_SOURCES)[number]["id"]) =>
      DEFAULT_SOURCES.find((source) => source.id === id)!.credential_fields.map(
        (field) => field.name,
      );
    expect(names("telegram")).toEqual(["phone", "api_id", "api_hash"]);
    expect(names("discord")).toEqual(["username", "password"]);
    expect(names("slack")).toEqual(["user_token", "cookie"]);
    expect(names("matrix")).toEqual(["homeserver_url", "username", "password"]);
    expect(names("instagram")).toEqual([
      "username",
      "password",
      "ig_user_id",
      "access_token",
    ]);
    for (const source of DEFAULT_SOURCES) {
      expect(
        source.credential_fields.some((field) => field.name === "mode"),
      ).toBe(false);
    }
  });

  it("tags the internal sign-in mode the bridge expects", () => {
    expect(signInModeFor("telegram")).toBe("user");
    expect(signInModeFor("discord")).toBe("user");
    expect(signInModeFor("instagram")).toBe("user");
    expect(signInModeFor("instagram", "bot")).toBe("bot");
    expect(signInModeFor("instagram", "user")).toBe("user");
    expect(signInModeFor("instagram", null)).toBe("user");
    expect(signInModeFor("facebook", "user")).toBe("bot");
  });

  it("keeps Instagram's Graph fields apart from the personal fields", () => {
    const fields = SOURCE_META.instagram.credential_fields;
    const names = (mode: "bot" | "user") =>
      credentialFields(fields, signInModeFor("instagram", mode)).map(
        (field) => field.name,
      );
    expect(names("user")).toEqual(["username", "password"]);
    expect(names("bot")).toEqual(["ig_user_id", "access_token"]);
  });

  it("never lets a session stand in for the password", () => {
    const fields = credentialFields(SOURCE_META.instagram.credential_fields, "user");
    expect(firstMissingCredential(fields, { username: "me" })?.name).toBe(
      "password",
    );
    expect(
      firstMissingCredential(fields, { username: "me", session: '{"cookies":[]}' })
        ?.name,
    ).toBe("password");
  });

  it("sends trimmed values plus the mode tag", () => {
    const telegram = DEFAULT_SOURCES.find((source) => source.id === "telegram")!;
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

  it("asks for a login code where the network sends one", () => {
    expect(supportsInteractiveLogin("telegram")).toBe(true);
    expect(supportsInteractiveLogin("instagram")).toBe(true);
    expect(supportsInteractiveLogin("discord")).toBe(true);
    expect(supportsInteractiveLogin("slack")).toBe(true);
    expect(supportsInteractiveLogin("snapchat")).toBe(true);
    expect(supportsInteractiveLogin("facebook")).toBe(false);
  });

  it("selects a known source from the accounts route param", () => {
    expect(sourceFromRouteParam("telegram")).toBe("telegram");
    expect(sourceFromRouteParam(["instagram"])).toBe("instagram");
    expect(sourceFromRouteParam("whatsapp")).toBe("whatsapp");
    expect(sourceFromRouteParam("local")).toBeNull();
    expect(sourceFromRouteParam("")).toBeNull();
    expect(sourceFromRouteParam(undefined)).toBeNull();
  });

  it("offers a QR sign-in only where the app approves the scan", () => {
    expect(supportsQrLogin("discord")).toBe(true);
    expect(supportsQrLogin("telegram")).toBe(false);
    expect(supportsQrLogin("slack")).toBe(false);
    expect(supportsQrLogin("whatsapp")).toBe(false);
  });

  it("shows Discord's username and password only", () => {
    const fields = SOURCE_META.discord.credential_fields;
    const visible = credentialFields(fields, signInModeFor("discord"));
    expect(visible.map((field) => field.name)).toEqual([
      "username",
      "password",
    ]);
    expect(visible.every((field) => field.when === "user")).toBe(true);
    expect(visible.find((field) => field.name === "password")?.type).toBe("password");
    expect(visible.some((field) => field.name === "user_token")).toBe(false);
    expect(credentialFields(fields, "bot")).toEqual([]);
  });

  it("hides a server-advertised Discord token field, leaving Slack's", () => {
    const discord = normalizeCredentialFields([
      { name: "username", label: "Discord username or email", kind: "string", required: false, when: "user" },
      { name: "password", label: "Password", kind: "secret", secret: true, required: false, when: "user" },
      { name: "user_token", label: "Account token", kind: "secret", secret: true, required: false, when: "user" },
    ]);
    expect(loginFormFields(discord, "discord").map((field) => field.name)).toEqual([
      "username",
      "password",
    ]);
    expect(
      loginFormFields(discord, "discord", { includeDiscordToken: true }).map(
        (field) => field.name,
      ),
    ).toEqual(["username", "password", "user_token"]);
    const slack = normalizeCredentialFields([
      { name: "user_token", label: "Session token", kind: "secret", secret: true, required: true },
    ]);
    expect(loginFormFields(slack, "slack").map((field) => field.name)).toEqual([
      "user_token",
    ]);
  });

  it("sends Discord's username and password without the token field", () => {
    const fields = loginFormFields(
      SOURCE_META.discord.credential_fields,
      "discord",
    );
    expect(
      buildAccountCredentials(
        fields,
        { username: " me ", password: " pw ", user_token: " abc " },
        "user",
      ),
    ).toEqual({ username: "me", password: "pw", mode: "user" });
    expect(buildAccountCredentials(fields, {}, "user")).toEqual({ mode: "user" });
  });

  it("requires Discord's username and password, keeping the legacy token fallback", () => {
    const fields = loginFormFields(
      credentialFields(SOURCE_META.discord.credential_fields, "user"),
      "discord",
    );
    expect(fields.map((field) => field.name)).toEqual(["username", "password"]);
    expect(firstMissingCredential(fields, {})?.name).toBe("username");
    expect(
      firstMissingCredential(fields, { username: "me" })?.name,
    ).toBe("password");
    expect(
      firstMissingCredential(fields, { username: "me", password: "hunter2" }),
    ).toBeNull();
    // A stored or pasted token still satisfies the pair on the server path.
    expect(firstMissingCredential(fields, { user_token: "abc" })).toBeNull();
    // Every other source keeps its required fields.
    const matrix = credentialFields(SOURCE_META.matrix.credential_fields, "user");
    expect(firstMissingCredential(matrix, {})?.name).toBe("homeserver_url");
    expect(
      firstMissingCredential(matrix, {
        homeserver_url: "https://matrix.org",
        username: "@me:matrix.org",
        password: "hunter2",
      }),
    ).toBeNull();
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

  it("keeps the 2FA method and masked destination through a rejected code", () => {
    const sent = applyLoginResult(EMPTY_LOGIN_FLOW, {
      state: "code_sent",
      detail: "Discord wants your 6-digit 2FA code.",
      method: "sms",
      destination: "+420 *** 789",
    });
    expect(sent.phase).toBe("code");
    expect(sent.method).toBe("sms");
    expect(sent.destination).toBe("+420 *** 789");

    const wrong = applyLoginResult(sent, {
      state: "code_invalid",
      detail: "Discord rejected that 2FA code",
    });
    expect(wrong.phase).toBe("code");
    expect(wrong.method).toBe("sms");
    expect(wrong.destination).toBe("+420 *** 789");

    const done = applyLoginResult(wrong, { state: "connected", detail: null });
    expect(done.method).toBeNull();
    expect(done.destination).toBeNull();
    expect(normalizeLoginMethod("SMS")).toBe("sms");
    expect(normalizeLoginMethod("telegram")).toBeNull();
    expect(normalizeLoginMethod(null)).toBeNull();
  });

  it("treats a captcha challenge as an answerable step, not a failure", () => {
    const next = applyLoginResult(EMPTY_LOGIN_FLOW, {
      state: "captcha_required",
      detail: "Solve the captcha.",
      captcha: {
        sitekey: "site-key",
        service: "hcaptcha",
        rqdata: "rq-data",
      },
    });
    expect(next.phase).toBe("captcha");
    expect(next.error).toBeNull();
    expect(next.captcha).toMatchObject({
      sitekey: "site-key",
      rqdata: "rq-data",
    });
    expect(loginWaitsForCaptcha(next)).toBe(true);
    expect(loginPanelFor(next)).toEqual({
      heading: null,
      input: null,
      resend: false,
    });
    expect(loginPhaseFor("captcha_required")).toBe("captcha");
  });

  it("keeps the captcha step open when the answer asks for another", () => {
    const first = applyLoginResult(EMPTY_LOGIN_FLOW, {
      state: "captcha_required",
      captcha: { sitekey: "site-key", service: "hcaptcha" },
    });
    const again = applyLoginResult(first, {
      state: "captcha_required",
      captcha: null,
    });
    expect(again.captcha?.sitekey).toBe("site-key");
    expect(loginWaitsForCaptcha(again)).toBe(true);
  });

  it("clears the captcha once the sign-in moves on", () => {
    const captcha = applyLoginResult(EMPTY_LOGIN_FLOW, {
      state: "captcha_required",
      captcha: { sitekey: "site-key", service: "hcaptcha" },
    });
    const code = applyLoginResult(captcha, {
      state: "code_sent",
      detail: "2FA code sent",
    });
    expect(code.phase).toBe("code");
    expect(code.captcha).toBeNull();
    expect(loginWaitsForCaptcha(code)).toBe(false);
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

  it("decides what the login panel offers per phase", () => {
    const panel = (phase: AccountLoginFlow["phase"]) =>
      loginPanelFor({ phase, detail: null, error: null });

    // A 404 is terminal: no code prompt and no retry that would repeat it.
    expect(panel("error")).toEqual({
      heading: "failed",
      input: null,
      resend: false,
    });
    expect(panel("code")).toMatchObject({ heading: "code", input: "code" });
    expect(panel("password")).toMatchObject({
      heading: "password",
      input: "password",
    });
    // The first step has nothing to type yet; it only sends the code.
    expect(panel("start")).toMatchObject({ heading: null, input: null, resend: true });
  });

  it("blames the source that failed, never another app", () => {
    expect(loginFailureNote("discord")).toMatch(/^Discord wants a captcha/);
    expect(loginFailureNote("discord")).toMatch(/email and password/i);
    expect(loginFailureNote("discord")).not.toContain("Use the QR code");
    expect(loginFailureNote("instagram")).toMatch(/^Instagram needs a fresh sign-in/);
    expect(loginFailureNote("instagram")).toMatch(/in-app browser/i);
    expect(loginFailureNote("instagram")).toMatch(/password/i);
    expect(loginFailureNote("telegram")).toBeNull();
  });

  it("keeps a server-advertised session field out of the password form", () => {
    const fields = [
      ...credentialFields(SOURCE_META.instagram.credential_fields, "user"),
      {
        name: "session",
        label: "Session",
        type: "password" as const,
        required: false,
        placeholder: null,
        help: null,
        options: null,
        when: null,
      },
    ];
    const visible = loginFormFields(fields).map((field) => field.name);
    expect(visible).toEqual(["username", "password"]);
    expect(visible).not.toContain("session");
  });
});

describe("QR login", () => {
  const start = () =>
    startedQrFlow(
      {
        state: "pending",
        qr: "https://discord.com/ra/ticket",
        expires_in: 120,
        detail: null,
      },
      1_000,
    );

  it("starts pending with the ticket and its expiry", () => {
    const flow = start();
    expect(flow.phase).toBe("pending");
    expect(flow.qr).toBe("https://discord.com/ra/ticket");
    expect(flow.expires_at).toBe(1_000 + 120_000);
  });

  it("shows the server's reason when no code came back", () => {
    const refused = startedQrFlow({
      state: "error",
      qr: null,
      expires_in: 0,
      detail: "Discord refused the QR sign-in request",
    });
    expect(refused.phase).toBe("error");
    expect(refused.qr).toBeNull();
    expect(refused.detail).toMatch(/refused/i);
    const empty = startedQrFlow({
      state: "error",
      qr: null,
      expires_in: 0,
      detail: null,
    });
    expect(empty.detail).toMatch(/did not return a QR code/i);
  });

  it("treats a missing expiry as a code without a countdown", () => {
    const flow = startedQrFlow(
      { state: "pending", qr: "qr", expires_in: 0, detail: null },
      1_000,
    );
    expect(flow.expires_at).toBeNull();
    expect(qrAcceptsScan(flow, 10_000_000)).toBe(true);
    expect(qrSecondsLeft(flow, 1_000)).toBe(0);
  });

  it("maps the four poll states onto a UI phase", () => {
    expect(qrPhaseFor("pending")).toBe("pending");
    expect(qrPhaseFor("connected")).toBe("connected");
    expect(qrPhaseFor("expired")).toBe("expired");
    expect(qrPhaseFor("error")).toBe("error");
    // An unknown word is a broken answer, not a scan still waiting.
    expect(qrPhaseFor("approved")).toBe("error");
  });

  it("keeps the code while pending and drops it once it cannot be scanned", () => {
    const pending = start();
    const stillPending = applyQrResult(pending, { state: "pending", detail: null });
    expect(stillPending.phase).toBe("pending");
    expect(stillPending.qr).toBe(pending.qr);

    const connected = applyQrResult(stillPending, {
      state: "connected",
      detail: "Signed in as you.",
    });
    expect(connected.phase).toBe("connected");
    expect(connected.qr).toBeNull();
    expect(connected.detail).toBe("Signed in as you.");

    const expired = applyQrResult(start(), { state: "expired", detail: null });
    expect(expired.phase).toBe("expired");
    expect(expired.qr).toBeNull();

    const failed = applyQrResult(start(), {
      state: "error",
      detail: "  Could not reach Discord.  ",
    });
    expect(failed.phase).toBe("error");
    expect(failed.detail).toBe("Could not reach Discord.");
  });

  it("stops showing a code after its ticket runs out", () => {
    const flow = start();
    expect(qrAcceptsScan(flow, 1_000)).toBe(true);
    expect(qrSecondsLeft(flow, 1_000)).toBe(120);
    expect(qrSecondsLeft(flow, 61_000)).toBe(60);
    expect(qrAcceptsScan(flow, 121_000)).toBe(false);
    expect(qrSecondsLeft(flow, 121_000)).toBe(0);
    expect(qrAcceptsScan(null, 1_000)).toBe(false);
    // A ticket whose scan already landed is never offered again.
    const done: AccountQrFlow = { ...flow, phase: "connected", qr: null };
    expect(qrAcceptsScan(done, 2_000)).toBe(false);
  });
});

describe("reconnect", () => {
  it("signs a Discord user account in again instead of replaying its token", () => {
    expect(reconnectNeedsLogin({ source: "discord", mode: "user" })).toBe(true);
    expect(reconnectNeedsLogin({ source: "discord", mode: null })).toBe(true);
    // A bot token is not a person's session and has no QR sign-in.
    expect(reconnectNeedsLogin({ source: "discord", mode: "bot" })).toBe(false);
  });

  it("keeps the plain start where a stored session can work", () => {
    expect(reconnectNeedsLogin({ source: "whatsapp", mode: null })).toBe(false);
    expect(reconnectNeedsLogin({ source: "telegram", mode: "user" })).toBe(false);
    expect(reconnectNeedsLogin({ source: "slack", mode: "user" })).toBe(true);
    expect(reconnectNeedsLogin({ source: "slack", mode: "bot" })).toBe(false);
    expect(reconnectNeedsLogin({ source: "snapchat", mode: null })).toBe(true);
  });
});

describe("missing media placeholder", () => {
  it("formats the stanza size", () => {
    expect(formatMediaSize(512)).toBe("512 B");
    expect(formatMediaSize(1536)).toBe("1.5 KB");
    expect(formatMediaSize(2048)).toBe("2.0 KB");
    expect(formatMediaSize(640 * 1024)).toBe("640 KB");
    expect(formatMediaSize(12 * 1024 * 1024)).toBe("12 MB");
    expect(formatMediaSize(Number.NaN)).toBeNull();
  });

  it("says a too-large document was too large, with its size", () => {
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
  });

  it("separates expired media from media WhatsApp never provided", () => {
    expect(
      mediaUnavailableText("video", {
        media_unavailable: true,
        media_unavailable_reason: "fetch_failed(404)",
      })?.detail,
    ).toBe("Expired on WhatsApp.");
    expect(
      mediaUnavailableText("video", {
        media_unavailable: true,
        media_unavailable_reason: "no_media_url",
      })?.detail,
    ).toBe("WhatsApp didn't provide this file.");
  });

  it("names a locked vault and skipped history", () => {
    expect(
      mediaUnavailableText("document", {
        media_unavailable: true,
        media_unavailable_reason: "upload_failed(423)",
      })?.detail,
    ).toBe("Your vault was locked when it arrived.");
    expect(
      mediaUnavailableText("image", {
        media_unavailable: true,
        media_unavailable_reason: "history_skipped",
        media_unavailable_size: 2048,
      }),
    ).toEqual({
      title: "Photo (2.0 KB)",
      detail: "Older history media was not downloaded.",
    });
  });

  it("keeps the old generic line when a row predates the reason", () => {
    expect(mediaUnavailableText("document", null)).toEqual({
      title: "Document unavailable",
      detail: "This attachment was not archived.",
    });
    expect(mediaUnavailableText("text", null)).toBeNull();
  });

  it("treats a voice message kind as audio when its media is missing", () => {
    expect(mediaUnavailableText("voice", null)).toEqual({
      title: "Audio unavailable",
      detail: "This attachment was not archived.",
    });
  });

  it("explains an unavailable view-once stub instead of a generic missing file", () => {
    // A withheld view-once stub may be a video, so the label stays neutral
    // even when the placeholder kind says "image".
    const expected = {
      title: "View-once media unavailable",
      detail: "This view-once media could not be opened. It may have already been viewed.",
      genericViewOnce: true,
    };
    expect(
      mediaUnavailableText("image", {
        media_unavailable: true,
        media_unavailable_reason: "view_once_unavailable",
      }),
    ).toEqual(expected);
    expect(
      mediaUnavailableText("video", {
        media_unavailable: true,
        media_unavailable_reason: "view_once_unavailable",
      }),
    ).toEqual(expected);
    // Unknown kinds still get the view-once placeholder when the message says so.
    expect(mediaUnavailableText("unknown", null, { viewOnce: true })).toEqual(
      expected,
    );
    expect(
      mediaUnavailableText("unknown", {
        media_unavailable_reason: "view_once_unavailable",
      }),
    ).toEqual(expected);
    // A view-once message with an unknown kind and any other reason never
    // falls through to a blank bubble.
    expect(
      mediaUnavailableText(
        "text",
        { media_unavailable_reason: "fetch_failed(404)" },
        { viewOnce: true },
      ),
    ).toEqual(expected);
    // Ordinary unavailable media keeps its kind-specific title/icon.
    expect(
      mediaUnavailableText("image", { media_unavailable: true }),
    ).toEqual({
      title: "Photo unavailable",
      detail: "This attachment was not archived.",
    });
  });

  it("recognises the bridge's system-kind view-once stub from content_type/media_unavailable", () => {
    // Even without the legacy reason string, content_type marks the stub.
    expect(
      mediaUnavailableText("system", {
        media_unavailable: true,
        content_type: "view_once_unavailable",
      }),
    ).toEqual({
      title: "View-once media unavailable",
      detail: "This view-once media could not be opened. It may have already been viewed.",
      genericViewOnce: true,
    });
    expect(
      mediaUnavailableText("image", {
        content_type: "view_once_unavailable",
      }),
    ).toEqual({
      title: "View-once media unavailable",
      detail: "This view-once media could not be opened. It may have already been viewed.",
      genericViewOnce: true,
    });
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
    // A real system notice (no view-once stub markers) stays a notice.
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
        kind: "system",
        view_once: true,
        raw_metadata: null,
      }),
    ).toBe(false);
    // A media-bearing view-once row with no attachment is a stub too.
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
  });

  it("shows the missing-media placeholder for a view-once stub with no media", () => {
    const base = {
      media: null,
      deleted: false,
      status: "delivered" as const,
      kind: "image" as const,
      view_once: true,
    };
    expect(messageMissingMedia(base)).toBe(true);
    expect(messageMissingMedia({ ...base, kind: "text" })).toBe(true);
    // The bridge stores unavailable view-once stubs as kind "system".
    expect(messageMissingMedia({ ...base, kind: "system" })).toBe(true);
    expect(messageMissingMedia({ ...base, status: "pending" })).toBe(false);
    expect(messageMissingMedia({ ...base, deleted: true })).toBe(false);
    expect(
      messageMissingMedia({
        ...base,
        view_once: false,
        kind: "text",
      }),
    ).toBe(false);
    expect(
      messageMissingMedia({
        ...base,
        view_once: false,
        kind: "document",
      }),
    ).toBe(true);
  });
});
