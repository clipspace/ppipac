"use client";

import { useEffect, useMemo, useState } from "react";
import type { Message } from "@ppipac/contracts";

import { ConfirmDialog } from "@/components/ui/confirm";
import { Button } from "@/components/ui/button";
import { CheckIcon } from "@/components/ui/icons";
import type { ChatSource, Poll } from "@/lib/beta";
import {
  hasVoted,
  isPollClosed,
  isPollExpired,
  pollOptionCounts,
  pollPercent,
  pollStatusLabel,
  pollTotalVotes,
  pollVoteHint,
  selectedOptionIds,
  voterNamesForOption,
} from "@/lib/polls";
import { SOURCE_LABELS } from "@/lib/capabilities";

interface PollCardProps {
  poll: Poll;
  message: Message;
  source: ChatSource;
  currentUserId: string;
  canClose: boolean;
  disabled?: boolean;
  onVote: (optionIds: string[]) => Promise<void>;
  onClosePoll: () => Promise<void>;
}

export function PollCard({
  poll,
  source,
  currentUserId,
  canClose,
  disabled = false,
  onVote,
  onClosePoll,
}: PollCardProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!poll.expires_at || poll.closed) return;
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, [poll.expires_at, poll.closed]);

  const closed = isPollClosed(poll, now);
  const expired = isPollExpired(poll, now);
  const votedOptions = useMemo(
    () => selectedOptionIds(poll, currentUserId),
    [poll, currentUserId],
  );
  const alreadyVoted = hasVoted(poll, currentUserId);
  const counts = useMemo(() => pollOptionCounts(poll), [poll]);
  const total = useMemo(() => pollTotalVotes(poll), [poll]);
  // Native polls are voted on the network. No bridge can vote as the user, so
  // only local polls expose vote controls; native polls show reported totals.
  const canVote = !poll.native && !closed && !alreadyVoted && !disabled;

  function toggle(optionId: string) {
    if (!canVote) return;
    if (poll.multiple) {
      setSelected((current) =>
        current.includes(optionId)
          ? current.filter((id) => id !== optionId)
          : [...current, optionId],
      );
    } else {
      setSelected([optionId]);
    }
  }

  async function submitVote() {
    if (!canVote || selected.length === 0) return;
    setPending(true);
    setError(null);
    try {
      await onVote(selected);
      setSelected([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The vote was not recorded.");
    } finally {
      setPending(false);
    }
  }

  async function closePoll() {
    setClosing(true);
    setError(null);
    try {
      await onClosePoll();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The poll was not closed.");
    } finally {
      setClosing(false);
    }
  }

  const checked = alreadyVoted ? votedOptions : selected;

  return (
    <div className="my-1 border-l-2 border-edge bg-paper px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2 text-2xs text-moss">
        <span className="border border-rule px-1.5 py-0.5 text-ink">
          {pollStatusLabel(poll, now)}
        </span>
        <span>{poll.multiple ? "Multiple choice" : "One choice"}</span>
        <span aria-hidden="true">·</span>
        <span>{total === 1 ? "1 vote" : `${total} votes`}</span>
        {poll.anonymous ? (
          <>
            <span aria-hidden="true">·</span>
            <span>Anonymous</span>
          </>
        ) : null}
        {poll.expires_at && !poll.closed ? (
          <>
            <span aria-hidden="true">·</span>
            <span>{expired ? "Expired" : `Closes ${formatExpiry(poll.expires_at)}`}</span>
          </>
        ) : null}
      </div>

      <p className="mt-2 font-serif text-md leading-6 text-ink">{poll.question}</p>

      <fieldset className="mt-2.5 space-y-1.5" disabled={!canVote || pending}>
        <legend className="sr-only">Poll options</legend>
        {poll.options.map((option) => {
          const count = counts[option.id] ?? 0;
          const percent = pollPercent(count, total);
          const checkedNow = checked.includes(option.id);
          const names = voterNamesForOption(poll, option.id);
          return (
            <label
              key={option.id}
              className={`block cursor-pointer border px-2.5 py-2 transition-colors ${
                checkedNow ? "border-edge bg-paper-sunk" : "border-rule hover:bg-paper-sunk"
              } ${!canVote ? "cursor-default" : ""}`}
            >
              <span className="flex items-start gap-2">
                <input
                  type={poll.multiple ? "checkbox" : "radio"}
                  name={`poll-${poll.id}`}
                  value={option.id}
                  checked={checkedNow}
                  onChange={() => toggle(option.id)}
                  disabled={!canVote}
                  className="mt-1 h-3.5 w-3.5 shrink-0 accent-ink"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-sm leading-5 text-ink">{option.text}</span>
                    <span className="shrink-0 text-2xs tabular-nums text-moss">
                      {percent}% · {count}
                    </span>
                  </span>
                  <span className="mt-1 block h-1 bg-rule" aria-hidden="true">
                    <span
                      className={`block h-full ${
                        poll.native ? "bg-edge" : "bg-ink"
                      }`}
                      style={{ width: `${percent}%` }}
                    />
                  </span>
                  {names.length > 0 ? (
                    <span className="mt-1 block text-2xs leading-4 text-moss">
                      {names.slice(0, 6).join(", ")}
                      {names.length > 6 ? ` and ${names.length - 6} more` : ""}
                    </span>
                  ) : poll.anonymous ? (
                    <span className="mt-1 block text-2xs leading-4 text-moss">
                      Anonymous votes
                    </span>
                  ) : null}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>

      {alreadyVoted ? (
        <p className="mt-2 inline-flex items-center gap-1 text-2xs text-moss">
          <CheckIcon className="h-3 w-3" />
          You voted. A second vote is not accepted.
        </p>
      ) : null}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {canVote ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void submitVote()}
            disabled={pending || selected.length === 0}
          >
            {pending ? "Recording vote…" : "Vote"}
          </Button>
        ) : null}
        {canClose && !closed ? (
          <Button
            variant="quiet"
            size="sm"
            onClick={() => setCloseOpen(true)}
            disabled={closing}
          >
            {closing ? "Closing…" : "Close poll"}
          </Button>
        ) : null}
        {closed ? <span className="text-2xs text-moss">Voting is closed.</span> : null}
      </div>

      <p className="mt-2 text-2xs leading-4 text-moss">
        {pollVoteHint(poll, source)}
        {poll.native
          ? ` ${SOURCE_LABELS[source]} reports the totals; ppipac does not invent voters.`
          : ""}
      </p>

      {error ? (
        <p role="alert" className="mt-1.5 text-2xs leading-5 text-danger">
          {error}
        </p>
      ) : null}

      <ConfirmDialog
        open={closeOpen}
        onClose={() => setCloseOpen(false)}
        title="Close this poll?"
        description="No further votes are accepted. Totals stay in the conversation."
        confirmLabel="Close poll"
        tone="default"
        onConfirm={closePoll}
      >
        <p className="text-sm leading-6 text-moss">
          {poll.native
            ? `ppipac asks ${SOURCE_LABELS[source]} to close the poll where the API allows it. If the network refuses, the poll stays open.`
            : "The local poll closes and its result is posted to the chat as a normal message."}
        </p>
      </ConfirmDialog>
    </div>
  );
}

function formatExpiry(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "soon";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
