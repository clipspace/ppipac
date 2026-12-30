import type { Poll } from "@/lib/beta";

/** Optional contact/participant lookup, mirroring mobile `PollNameLookup`. */
export interface PollNameLookup {
  nameFor(id: string): string | null;
}

export interface PollVoterEntry {
  /** Stable dedupe key: voter id when present, otherwise the trimmed name. */
  key: string;
  id: string;
  name: string | null;
}

function clean(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

/**
 * Distinct voters for every option, merging native ballots (`poll.voters`) and
 * local votes (`poll.votes`). Directory names fill gaps the bridge left, and
 * two different people who share a display name stay visible because ids win
 * over names for deduplication.
 */
export function pollVotersByOption(
  poll: Poll,
  directory?: PollNameLookup | null,
): Record<string, PollVoterEntry[]> {
  const voters = Array.isArray(poll.voters) ? poll.voters : [];
  const votes = Array.isArray(poll.votes) ? poll.votes : [];
  const byOption: Record<string, PollVoterEntry[]> = {};

  for (const option of poll.options ?? []) {
    const entries: PollVoterEntry[] = [];
    const seen = new Map<string, PollVoterEntry>();

    const add = (
      rawId: string | null | undefined,
      rawName: string | null | undefined,
    ) => {
      const id = clean(rawId);
      const contact = id ? clean(directory?.nameFor(id)) : "";
      const name = contact || clean(rawName);
      if (!id && !name) return;
      const key = id ? `id:${id}` : `name:${name.toLocaleLowerCase()}`;
      const existing = seen.get(key);
      if (existing) {
        if (!existing.name && name) existing.name = name;
        return;
      }
      const entry: PollVoterEntry = { key, id, name: name || null };
      seen.set(key, entry);
      entries.push(entry);
    };

    for (const voter of voters) {
      if (
        !voter ||
        typeof voter !== "object" ||
        !Array.isArray(voter.options) ||
        !voter.options.includes(option.id)
      ) {
        continue;
      }
      add(voter.id, voter.name);
    }
    for (const vote of votes) {
      if (
        !vote ||
        typeof vote !== "object" ||
        vote.option_id !== option.id
      ) {
        continue;
      }
      add(vote.voter_id, vote.voter_name);
    }
    byOption[option.id] = entries;
  }

  return byOption;
}

/** Distinct people across all options (one person can pick several options). */
export function pollKnownVoterCount(
  votersByOption: Record<string, PollVoterEntry[]>,
): number {
  const seen = new Set<string>();
  for (const entries of Object.values(votersByOption)) {
    for (const entry of entries) seen.add(entry.key);
  }
  return seen.size;
}
