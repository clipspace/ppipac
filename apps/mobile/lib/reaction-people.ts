import type { Reaction } from "@ppipac/contracts";

import {
  identityLookupKeys,
  lookupIdentityMap,
  validDisplayName,
  validPhoneNumber,
} from "./contact-names";
import { formatPhone } from "./format";
import { translateCurrent } from "./i18n/locales";
import { reactionEmojiKey } from "./reaction-emoji";

/** Participant/contact lookup for reactors without a server name. */
export type ReactionPeopleLookup =
  | ReadonlyMap<string, string>
  | Readonly<Record<string, string | undefined>>;

export interface ReactionPerson {
  id: string;
  label: string;
  isSelf: boolean;
}

export interface ReactionPeopleGroup {
  emoji: string;
  key: string;
  count: number;
  reactors: ReactionPerson[];
}

export interface ReactionPeopleOptions {
  /** Local user id; its reaction is labelled "You" and listed first. */
  userId?: string | null;
  names?: ReactionPeopleLookup;
  phones?: ReactionPeopleLookup;
  youLabel?: string;
  unknownLabel?: string;
}

function lookupValue(
  lookup: ReactionPeopleLookup | undefined,
  id: string,
): string {
  if (!lookup) return "";
  if (lookup instanceof Map) {
    const value = lookupIdentityMap(lookup, id);
    return typeof value === "string" ? value.trim() : "";
  }
  const record = lookup as Readonly<Record<string, string | undefined>>;
  for (const key of [id, ...identityLookupKeys(id)]) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return "";
}

/**
 * A reactor's display label: the resolved name, then the participant/contact
 * name, then the phone label, then a phone JID formatted as a number, and
 * finally a neutral "Someone". Raw LIDs/ids are identifiers, not people, so
 * they are never printed.
 */
function reactorLabel(
  id: string,
  isSelf: boolean,
  options: ReactionPeopleOptions,
): string {
  if (isSelf) {
    const you = options.youLabel?.trim();
    return you || translateCurrent("chat.you");
  }
  const name = validDisplayName(lookupValue(options.names, id));
  if (name !== null) return name;
  const phone = validPhoneNumber(lookupValue(options.phones, id));
  if (phone !== null) return phone;
  const token = id.split(/[@:]/)[0] ?? "";
  if (id.endsWith("@s.whatsapp.net") && /^\d+$/.test(token)) {
    return formatPhone(`+${token}`);
  }
  const unknown = options.unknownLabel?.trim();
  return unknown || translateCurrent("seen.someone");
}

function reactionTime(value: string): number {
  const time = Date.parse(value);
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
}

/**
 * Who reacted with which emoji, for the reaction-details sheet.
 *
 * Matches the chips: one reaction per sender (a legacy row may carry several,
 * so the newest wins), grouped by `reactionEmojiKey` (variation-selector forms
 * merge, skin tones stay separate, the first stored glyph names the group), in
 * chip order (order of first appearance of each sender's latest reaction).
 * Within a group, the signed-in user comes first, then everyone else by
 * timestamp ascending, with the sender id as a deterministic tie-break.
 */
export function reactionPeople(
  reactions: readonly Reaction[],
  options: ReactionPeopleOptions = {},
): ReactionPeopleGroup[] {
  if (reactions.length === 0) return [];
  const userId = options.userId ?? null;

  // One reaction per person; a cached row written before that rule may still
  // carry several emojis from one sender, so keep their newest one.
  const latest = new Map<string, Reaction>();
  for (const reaction of reactions) {
    const previous = latest.get(reaction.sender_id);
    if (!previous || reaction.timestamp >= previous.timestamp) {
      latest.set(reaction.sender_id, reaction);
    }
  }

  const groups = new Map<string, ReactionPeopleGroup>();
  const timestamps = new Map<string, string>();
  for (const reaction of latest.values()) {
    // Legacy rows may store `❤` while another sender's row has `❤️`; group
    // those variation-selector forms under one section (first stored glyph
    // wins), exactly like the reaction chips.
    const key = reactionEmojiKey(reaction.emoji);
    let group = groups.get(key);
    if (!group) {
      group = {
        emoji: reaction.emoji,
        key,
        count: 0,
        reactors: [],
      };
      groups.set(key, group);
    }
    const isSelf =
      userId !== null && userId !== "" && reaction.sender_id === userId;
    group.reactors.push({
      id: reaction.sender_id,
      label: reactorLabel(reaction.sender_id, isSelf, options),
      isSelf,
    });
    group.count += 1;
    timestamps.set(`${key}\u0000${reaction.sender_id}`, reaction.timestamp);
  }

  for (const group of groups.values()) {
    group.reactors.sort((left, right) => {
      if (left.isSelf !== right.isSelf) return left.isSelf ? -1 : 1;
      const leftAt = reactionTime(
        timestamps.get(`${group.key}\u0000${left.id}`) ?? "",
      );
      const rightAt = reactionTime(
        timestamps.get(`${group.key}\u0000${right.id}`) ?? "",
      );
      if (leftAt !== rightAt) return leftAt - rightAt;
      if (left.id === right.id) return 0;
      return left.id < right.id ? -1 : 1;
    });
  }

  return [...groups.values()];
}
