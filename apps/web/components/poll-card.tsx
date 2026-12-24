"use client";

import { useEffect, useMemo, useState } from "react";
import type { Message } from "@ppipac/contracts";

import { ConfirmDialog } from "@/components/ui/confirm";
import { Button } from "@/components/ui/button";
import { CheckIcon } from "@/components/ui/icons";
import type { Capabilities, ChatSource, Poll } from "@/lib/beta";
import {
  canVoteInPoll,
  hasVoted,
  isPollClosed,
  isPollExpired,
  pollCountsArePartial,
  pollOptionCounts,
  pollPercent,
  pollTotalVotes,
  pollVoteDisplayState,
  selectedOptionIds,
  voterNamesForOption,
} from "@/lib/polls";
import {
  SOURCE_LABELS,
  supportsNativePollVoting,
} from "@/lib/capabilities";
import { useI18n } from "@/lib/i18n";

interface PollCardProps {
  poll: Poll;
  message: Message;
  source: ChatSource;
  capabilities: Capabilities;
  currentUserId: string;
  accountBacked?: boolean;
  canClose: boolean;
  disabled?: boolean;
  onVote: (optionIds: string[]) => Promise<void>;
  onClosePoll: () => Promise<void>;
}

export function PollCard({
  poll,
  source,
  capabilities,
  currentUserId,
  accountBacked = false,
  canClose,
  disabled = false,
  onVote,
  onClosePoll,
}: PollCardProps) {
  const { t, locale } = useI18n();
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
  const partial = pollCountsArePartial(poll);
  const hasVoterNames = poll.options.some(
    (option) => voterNamesForOption(poll, option.id).length > 0,
  );
  // A native poll needs `native_polls` on this account and a source that can
  // vote as the paired account (WhatsApp); a local poll needs `local_polls`.
  // Closed, already-voted and pending polls are not votable.
  const canVote = canVoteInPoll(poll, capabilities, source, {
    now,
    voted: alreadyVoted,
    disabled,
    accountBacked,
  });
  const sourceLabel = SOURCE_LABELS[source];
  const displayState = pollVoteDisplayState(poll, {
    canVote,
    voted: alreadyVoted,
    now,
  });
  const settledVoted = displayState === "voted";
  const resultsOnly = displayState === "readonly" && !closed;
  const statusLabel = poll.closed
    ? t("poll.statusClosed")
    : expired
      ? t("poll.statusExpired")
      : poll.native
        ? t("poll.statusNative")
        : t("poll.statusLocal");
  const votesLabel =
    total === 1
      ? t("poll.votesOne", { count: total })
      : t("poll.votesMany", { count: total });
  // A native single-choice poll votes on the first click, like the network's
  // own client. Multiple choice still needs an explicit submit so a voter can
  // assemble a set.
  const showSubmit = canVote && (poll.multiple || !poll.native);

  function voteHint(): string {
    if (poll.closed) return t("poll.hintClosed");
    if (expired) return t("poll.hintExpired");
    if (poll.native) {
      return supportsNativePollVoting(source, capabilities, accountBacked)
        ? t("poll.hintNative", { source: sourceLabel })
        : t("poll.hintNativeReadOnly", { source: sourceLabel });
    }
    return t("poll.hintLocal");
  }

  function toggle(optionId: string) {
    if (!canVote || pending) return;
    if (poll.multiple) {
      setSelected((current) =>
        current.includes(optionId)
          ? current.filter((id) => id !== optionId)
          : [...current, optionId],
      );
      return;
    }
    if (poll.native) {
      void castVote([optionId], true);
      return;
    }
    setSelected([optionId]);
  }

  async function castVote(optionIds: string[], immediate = false) {
    if (!canVote || pending || optionIds.length === 0) return;
    setPending(true);
    setError(null);
    // Optimistically mark the option while the request is in flight so a
    // single click gives immediate feedback; a failure clears it again.
    if (immediate) setSelected(optionIds);
    try {
      await onVote(optionIds);
      setSelected([]);
    } catch {
      if (immediate) setSelected([]);
      setError(t("poll.voteFailed"));
    } finally {
      setPending(false);
    }
  }

  async function closePoll() {
    setClosing(true);
    setError(null);
    try {
      await onClosePoll();
    } catch {
      setError(t("poll.closeFailed"));
    } finally {
      setClosing(false);
    }
  }

  const checked =
    displayState === "voted"
      ? votedOptions
      : displayState === "open"
        ? selected
        : [];

  return (
    <div className="my-1 border-l-2 border-edge bg-paper px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2 text-2xs text-moss">
        <span className="border border-rule px-1.5 py-0.5 text-ink">
          {statusLabel}
        </span>
        {resultsOnly ? (
          <span className="border border-rule px-1.5 py-0.5">
            {t("poll.resultsOnly")}
          </span>
        ) : null}
        <span>{poll.multiple ? t("poll.multipleChoice") : t("poll.singleChoice")}</span>
        <span aria-hidden="true">·</span>
        <span>{votesLabel}</span>
        {partial ? (
          <>
            <span aria-hidden="true">·</span>
            <span>{t("poll.countsPartial")}</span>
          </>
        ) : null}
        {poll.anonymous && !hasVoterNames ? (
          <>
            <span aria-hidden="true">·</span>
            <span>{t("poll.anonymous")}</span>
          </>
        ) : null}
        {poll.expires_at && !poll.closed ? (
          <>
            <span aria-hidden="true">·</span>
            <span>
              {expired
                ? t("poll.statusExpired")
                : t("poll.closes", {
                    time: formatExpiry(poll.expires_at, locale, t("poll.soon")),
                  })}
            </span>
          </>
        ) : null}
      </div>

      <p className="mt-2 font-serif text-md leading-6 text-ink">{poll.question}</p>

      <fieldset className="mt-2.5 space-y-1.5" disabled={!canVote || pending}>
        <legend className="sr-only">{t("poll.options")}</legend>
        {poll.options.map((option) => {
          const count = counts[option.id] ?? 0;
          const percent = pollPercent(count, total);
          const checkedNow = checked.includes(option.id);
          const names = voterNamesForOption(poll, option.id);
          const optionClass =
            displayState === "open"
              ? checkedNow
                ? "cursor-pointer border-signal bg-paper-sunk"
                : "cursor-pointer border-rule hover:border-signal hover:bg-paper-sunk"
              : displayState === "voted"
                ? checkedNow
                  ? "cursor-default border-moss/40 bg-paper-sunk"
                  : "cursor-default border-rule bg-transparent"
                : "cursor-default border-rule bg-transparent";
          const markerClass = [
            "grid h-3.5 w-3.5 shrink-0 place-items-center border transition-colors",
            poll.multiple ? "rounded-[3px]" : "rounded-full",
            "peer-focus-visible:ring-2 peer-focus-visible:ring-signal peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-paper",
            displayState === "open"
              ? checkedNow
                ? "border-signal bg-signal text-paper"
                : "border-signal bg-paper-raised text-signal group-hover:border-ink"
              : displayState === "voted"
                ? checkedNow
                  ? "border-moss/60 bg-moss/25 text-moss"
                  : "border-moss/40 bg-transparent text-moss"
                : "border-moss/40 bg-transparent text-transparent",
          ].join(" ");
          return (
            <label
              key={option.id}
              className={`group block border px-2.5 py-2 transition-colors ${optionClass}`}
            >
              <span className="flex items-start gap-2">
                <input
                  type={poll.multiple ? "checkbox" : "radio"}
                  name={`poll-${poll.id}`}
                  value={option.id}
                  checked={checkedNow}
                  onChange={() => toggle(option.id)}
                  disabled={!canVote}
                  className="peer sr-only"
                />
                <span aria-hidden="true" className={markerClass}>
                  {checkedNow ? <CheckIcon className="h-3 w-3" /> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-sm leading-5 text-ink">
                      {option.text}
                      {settledVoted && checkedNow ? (
                        <span className="ml-2 border border-moss/40 px-1 py-0.5 text-2xs text-moss">
                          {t("poll.yourVote")}
                        </span>
                      ) : null}
                    </span>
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
                      {names.length > 6
                        ? ` ${t("poll.andMore", { count: names.length - 6 })}`
                        : ""}
                    </span>
                  ) : poll.anonymous && count > 0 ? (
                    <span className="mt-1 block text-2xs leading-4 text-moss">
                      {t("poll.anonymousVotes")}
                    </span>
                  ) : null}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>

      {settledVoted ? (
        <p className="mt-2 inline-flex items-center gap-1 text-2xs text-moss">
          <CheckIcon className="h-3 w-3" />
          {t("poll.voted")}
        </p>
      ) : null}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {showSubmit ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void castVote(selected)}
            disabled={pending || selected.length === 0}
          >
            {pending ? t("poll.recording") : t("poll.vote")}
          </Button>
        ) : null}
        {canClose && !closed ? (
          <Button
            variant="quiet"
            size="sm"
            onClick={() => setCloseOpen(true)}
            disabled={closing}
          >
            {closing ? t("poll.closing") : t("poll.close")}
          </Button>
        ) : null}
        {closed ? <span className="text-2xs text-moss">{t("poll.closed")}</span> : null}
      </div>

      <p className="mt-2 text-2xs leading-4 text-moss">{voteHint()}</p>

      {error ? (
        <p role="alert" className="mt-1.5 text-2xs leading-5 text-danger">
          {error}
        </p>
      ) : null}

      <ConfirmDialog
        open={closeOpen}
        onClose={() => setCloseOpen(false)}
        title={t("poll.closeTitle")}
        description={t("poll.closeDescription")}
        confirmLabel={t("poll.close")}
        tone="default"
        onConfirm={closePoll}
      >
        <p className="text-sm leading-6 text-moss">
          {poll.native
            ? t("poll.closeNativeNote", { source: sourceLabel })
            : t("poll.closeLocalNote")}
        </p>
      </ConfirmDialog>
    </div>
  );
}

function formatExpiry(value: string, locale: string, fallback: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
