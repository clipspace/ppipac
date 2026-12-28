//Co-created by ai DeepSeek V4.1 Flash 1017
import { randomBytes } from "node:crypto";

import {
  decryptPollVote,
  getKeyAuthor,
  jidNormalizedUser,
  messageSecretCrypto,
  normalizeMessageContent,
  proto,
  type WAMessage,
  type WAMessageKey,
} from "baileys";

import { optionHashBytes } from "../polls.js";
import {
  extractPoll,
  extractPollSecret,
  extractPollUpdate,
  extractPollVoteHashes,
} from "./normalize.js";

/**
 * Native WhatsApp poll ballots.
 *
 * WhatsApp has no vote RPC: a ballot is an ordinary message whose
 * `pollUpdateMessage` carries the selected options ("Poll Vote" message secret
 * addon) instead of readable content. The envelope is
 *
 * ```text
 * Message {
 *   pollUpdateMessage {
 *     pollCreationMessageKey { remoteJid, fromMe, id, participant? }
 *     vote { encPayload, encIv }
 *   }
 *   messageContextInfo { messageSecret }
 * }
 * ```
 *
 * where `encPayload` is `AES-256-GCM(HKDF(messageSecret))` over an encoded
 * `PollVoteMessage { selectedOptions: [sha256(optionText)[0..16], …] }` and the
 * AEAD additional data is `"<pollMessageId>\u0000<voterJid>"`. That is the exact
 * inverse of Baileys' `decryptPollVote`, so the same crypto module is used for
 * both directions.
 */

/** AES-256-GCM nonce size WhatsApp uses for addon payloads. */
export const POLL_VOTE_IV_BYTES = 12;
/** The literal WA Web feeds into the addon HKDF for a ballot. */
export const POLL_VOTE_USE_CASE = "Poll Vote";

export interface PollBallotInput {
  /**
   * The voter's full new selection, exactly as the poll labels them. An empty
   * list is a retraction: WhatsApp takes the vote back when the sealed
   * `PollVoteMessage` selects nothing.
   */
  optionTexts: string[];
  /** WhatsApp message id of the poll creation message (the addon stanza id). */
  pollMessageId: string;
  /** JID of the poll creator (`originalSender` in the addon key). */
  pollCreatorJid: string;
  /** Our own JID (`addonSender`): the linked account casting the ballot. */
  voterJid: string;
  /** 32-byte `messageContextInfo.messageSecret` of the poll creation message. */
  messageSecret: Uint8Array;
  /** Fixed IV for tests; random when omitted. */
  iv?: Uint8Array;
}

export interface EncryptedPollBallot {
  encPayload: Uint8Array;
  encIv: Uint8Array;
}

/** Encode and encrypt one ballot; `decryptPollVote` is its counterpart. */
export function encryptPollBallot(
  input: PollBallotInput,
): EncryptedPollBallot {
  const plaintext = proto.Message.PollVoteMessage.encode({
    selectedOptions: input.optionTexts.map(optionHashBytes),
  }).finish();
  const iv = input.iv ?? new Uint8Array(randomBytes(POLL_VOTE_IV_BYTES));
  const encPayload = messageSecretCrypto.encryptAddon(
    plaintext,
    input.messageSecret,
    iv,
    input.pollMessageId,
    {
      originalSender: input.pollCreatorJid,
      addonSender: input.voterJid,
    },
    POLL_VOTE_USE_CASE,
  );
  return { encPayload, encIv: iv };
}

/** Build the `proto.Message` a vote is relayed as. */
export function buildPollVoteMessage(
  input: PollBallotInput & { pollKey: WAMessageKey },
): proto.IMessage {
  const ballot = encryptPollBallot(input);
  return {
    pollUpdateMessage: {
      pollCreationMessageKey: input.pollKey,
      vote: {
        encPayload: ballot.encPayload,
        encIv: ballot.encIv,
      },
    },
    // WA Web repeats the poll secret on the vote so a recipient device that
    // never kept the creation message can still decrypt the ballot.
    messageContextInfo: { messageSecret: input.messageSecret },
  };
}

/* ------------------------------------------------------------------------- */
/* History sync                                                              */
/* ------------------------------------------------------------------------- */

export interface HistoryVotes {
  /** poll message id → voter jid → option hashes (hex); empty means cleared. */
  ballots: Map<string, Map<string, string[]>>;
  /** Ballots that could not be sealed open (missing secret, wrong key, …). */
  undecrypted: number;
}

/** Where to find a poll's creator and secret when it is not in this batch. */
export type PollSecretLookup = (
  pollMessageId: string,
) => { creatorJid: string; messageSecret: Uint8Array | null } | undefined;

/**
 * Decrypt the poll ballots embedded in a `messaging-history.set` batch.
 *
 * Baileys hands history back as raw `WAMessage`s and never runs the addon
 * decryptor over them (the live path decrypts an addon and emits
 * `messages.update`; history goes straight to `messaging-history.set`). That
 * leaves every vote that arrived while this device was offline as an opaque
 * `pollUpdateMessage` — the same bytes, still decryptable with the poll
 * creation message's secret from the same batch.
 *
 * WhatsApp does not promise to include vote messages in history (Baileys issue
 * #561 reports batches where only the creation message survives), so this
 * recovers what the sync actually contains and nothing more.
 */
export function decryptHistoryVotes(
  messages: WAMessage[],
  meId: string,
  lookup: PollSecretLookup = () => undefined,
  /** Known LID↔PN counterparts of a JID; history keys rarely carry both. */
  aliases: (jid: string) => readonly string[] = () => [],
): HistoryVotes {
  const sources = new Map<
    string,
    {
      creatorJid: string;
      messageSecret: Uint8Array | null;
      key: WAMessageKey;
    }
  >();
  for (const message of messages) {
    const messageId = message.key.id;
    if (messageId === undefined || messageId === null) continue;
    const content = normalizeMessageContent(message.message);
    if (extractPoll(content, messageId) === null) continue;
    sources.set(messageId, {
      creatorJid: getKeyAuthor(message.key, meId),
      messageSecret: extractPollSecret(message.message),
      key: message.key,
    });
  }

  const ballots = new Map<string, Map<string, string[]>>();
  let undecrypted = 0;
  for (const message of messages) {
    const update = extractPollUpdate(normalizeMessageContent(message.message));
    if (update === null) continue;
    // A chunked history sync can split a chat across batches, so the creation
    // message may have arrived earlier in this session instead of in `messages`.
    const local = sources.get(update.pollMessageId);
    const source = local ?? lookup(update.pollMessageId);
    if (source === undefined) continue;
    const voterJid = getKeyAuthor(message.key, meId);
    if (voterJid === "") continue;
    if (source.messageSecret === null) {
      undecrypted += 1;
      continue;
    }

    const hashes = openPollVote(update.vote, {
      pollMessageId: update.pollMessageId,
      pollCreatorJid: source.creatorJid,
      voterJid,
      messageSecret: source.messageSecret,
      // The creation and ballot keys carry PN/LID alternates; the addon is
      // sealed against one concrete pair and history has no live session
      // lookup to fall back on.
      creatorJids:
        withAliases(
          local !== undefined
            ? keyAlternates(local.key, source.creatorJid)
            : [source.creatorJid],
          aliases,
        ),
      voterJids: withAliases(keyAlternates(message.key, voterJid), aliases),
    });
    if (hashes === null) {
      undecrypted += 1;
      continue;
    }

    const pollBallots = ballots.get(update.pollMessageId) ?? new Map();
    if (hashes.length === 0) {
      pollBallots.delete(voterJid);
    } else {
      pollBallots.set(voterJid, hashes);
    }
    ballots.set(update.pollMessageId, pollBallots);
  }
  return { ballots, undecrypted };
}

function withAliases(
  jids: readonly string[],
  aliases: (jid: string) => readonly string[],
): string[] {
  return jids.flatMap((jid) => [jid, ...aliases(jid)]);
}

/** JID forms a history key carries (stored author plus its PN/LID alternates). */
function keyAlternates(key: WAMessageKey, jid: string): string[] {
  const candidates = [
    jid,
    key.participant,
    key.participantAlt,
    key.remoteJid,
    key.remoteJidAlt,
  ];
  return candidates.filter(
    (candidate): candidate is string =>
      typeof candidate === "string" && candidate !== "",
  );
}

/**
 * Try the JID forms an addon key can use. WA seals a ballot against
 * `"<creator>\u0000<voter>"`, and the two sides are not always stored in the
 * same form (PN vs LID) — Baileys' own decryptor walks the same candidates.
 *
 * `creatorJids` / `voterJids` carry the alternates a caller knows about (the
 * key's `participantAlt` / `remoteJidAlt`, our own LID, …). Every combination is
 * tried because only the sealed pair opens the payload; the order only decides
 * which one is reported as used.
 */
export function openPollVote(
  vote: { encPayload: Uint8Array | null; encIv: Uint8Array | null },
  context: {
    pollMessageId: string;
    pollCreatorJid: string;
    voterJid: string;
    messageSecret: Uint8Array;
    creatorJids?: readonly (string | null | undefined)[];
    voterJids?: readonly (string | null | undefined)[];
  },
): string[] | null {
  if (vote.encPayload === null || vote.encIv === null) return null;
  const creators = jidForms(context.pollCreatorJid, context.creatorJids);
  const voters = jidForms(context.voterJid, context.voterJids);
  for (const pollCreatorJid of creators) {
    for (const voterJid of voters) {
      try {
        const decrypted = decryptPollVote(
          { encPayload: vote.encPayload, encIv: vote.encIv },
          {
            pollEncKey: context.messageSecret,
            pollCreatorJid,
            pollMsgId: context.pollMessageId,
            voterJid,
          },
        );
        return extractPollVoteHashes(decrypted);
      } catch {
        // Wrong JID form; try the next candidate.
      }
    }
  }
  return null;
}

/** A JID plus its normalized form and any known LID/PN alternates. */
function jidForms(
  primary: string,
  alternates: readonly (string | null | undefined)[] = [],
): string[] {
  const forms = new Set<string>();
  for (const candidate of [primary, ...alternates]) {
    if (typeof candidate !== "string" || candidate === "") continue;
    forms.add(candidate);
    const normalized = jidNormalizedUser(candidate);
    if (normalized !== "") forms.add(normalized);
  }
  return [...forms];
}
