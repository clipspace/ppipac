"use client";

import { useMemo } from "react";

import { Avatar } from "@/components/avatar";
import { Modal } from "@/components/ui/dialog";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import type { ChatSource, Poll } from "@/lib/beta";
import { useI18n } from "@/lib/i18n";
import {
  pollCountLabel,
  pollTally,
  pollVotersByOption,
  type PollNameLookup,
} from "@/lib/polls";

interface PollVotesSheetProps {
  open: boolean;
  onClose: () => void;
  poll: Poll;
  counts: Record<string, number>;
  chatId?: string;
  directory?: PollNameLookup | null;
  source: ChatSource;
}

/**
 * Voters grouped by option, opened from the card footer. On narrow web it
 * uses the shared `Modal` bottom sheet; on wide web a centred dialog.
 */
export function PollVotesSheet({
  open,
  onClose,
  poll,
  counts,
  chatId,
  directory,
  source,
}: PollVotesSheetProps) {
  const { t } = useI18n();
  const tally = useMemo(() => pollTally(poll), [poll]);
  const votersByOption = useMemo(
    () => pollVotersByOption(poll, directory),
    [poll, directory],
  );
  const fallbackLabel = t("poll.unknownVoter");
  const photosEnabled = Boolean(chatId) && sourceHasProfilePhotos(source);
  const groups = poll.options
    .map((option) => ({
      option,
      voters: votersByOption[option.id] ?? [],
    }))
    .filter((group) => group.voters.length > 0);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("poll.votesTitle")}
      description={poll.question}
      width="sm"
    >
      <div className="space-y-5 pb-[max(0.5rem,var(--safe-bottom))]">
        {groups.map(({ option, voters }) => {
          const count = counts[option.id] ?? 0;
          const countLabel = tally.known
            ? count === 1
              ? t("poll.votesOne", { count })
              : t("poll.votesMany", { count })
            : pollCountLabel(count, tally);
          return (
            <section key={option.id} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 flex-1 break-words text-[15px] font-semibold leading-[21px] text-ink">
                  {option.text}
                </p>
                <p className="shrink-0 text-micro leading-[15.4px] tabular-nums text-moss">
                  {countLabel}
                </p>
              </div>
              <ul className="space-y-0.5">
                {voters.map((voter) => {
                  const label = voter.name ?? fallbackLabel;
                  return (
                    <li
                      key={voter.key}
                      className="flex min-h-[52px] items-center gap-3 py-2"
                    >
                      <Avatar
                        name={label}
                        size={24}
                        chatId={chatId}
                        senderId={voter.id}
                        enabled={photosEnabled && Boolean(voter.id)}
                        eager
                      />
                      <span className="min-w-0 flex-1 truncate text-[15px] leading-[21px] text-ink">
                        {label}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
