"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { Message } from "@ppipac/contracts";

import { Avatar } from "@/components/avatar";
import { PollVotesSheet } from "@/components/poll-votes-sheet";
import { ConfirmDialog } from "@/components/ui/confirm";
import { CheckIcon, ShareIcon } from "@/components/ui/icons";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import type { Capabilities, ChatSource, Poll } from "@/lib/beta";
import {
  ballotToSend,
  canCastPollVote,
  canClosePoll,
  hasVoted,
  isPollClosed,
  isPollExpired,
  nextPollBallot,
  pollCountLabel,
  pollKnownVoterCount,
  pollStateRules,
  pollStatusLabel,
  pollTally,
  pollVoteDisplayState,
  pollVoteErrorKey,
  pollVoteFailure,
  pollVotersByOption,
  sameBallot,
  selectedOptionIds,
  type PollNameLookup,
} from "@/lib/polls";
import {
  SOURCE_LABELS,
  supportsNativePollVoting,
} from "@/lib/capabilities";
import { useI18n } from "@/lib/i18n";
import {
  buildPollSharePayload,
  shareOrCopy,
} from "@/lib/share";

export type { PollNameLookup };

interface PollCardProps {
  poll: Poll;
  message: Message;
  chatTitle?: string;
  senderLabel?: string;
  source: ChatSource;
  capabilities: Capabilities;
  currentUserId: string;
  accountBacked?: boolean;
  canClose: boolean;
  disabled?: boolean;
  /** Optional contact/participant lookup for voter initials and names. */
  directory?: PollNameLookup | null;
  /** Chat the poll lives in for voter avatars; defaults to message.chat_id. */
  chatId?: string;
  onVote: (optionIds: string[]) => Promise<void>;
  onClosePoll: () => Promise<void>;
}

export function PollCard({
  poll,
  message,
  chatTitle,
  senderLabel,
  source,
  capabilities,
  currentUserId,
  accountBacked = false,
  canClose,
  disabled = false,
  directory,
  chatId,
  onVote,
  onClosePoll,
}: PollCardProps) {
  const { t, locale } = useI18n();
  const [sharing, setSharing] = useState(false);
  const [shareNotice, setShareNotice] = useState<"copied" | "failed" | null>(
    null,
  );
  const [selected, setSelected] = useState<string[]>(() =>
    selectedOptionIds(poll, currentUserId),
  );
  const [pending, setPending] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [votesOpen, setVotesOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  // Source-aware lifecycle: WhatsApp native polls have no close/expiry on the
  // wire, so stale cached flags never show a closed card or stop the timer.
  const stateRules = pollStateRules(poll, source, capabilities);
  const honoursClosed = stateRules.honoursClosed;
  const honoursExpiry = stateRules.honoursExpiry;
  useEffect(() => {
    if (
      !poll.expires_at ||
      !honoursExpiry ||
      (honoursClosed && poll.closed)
    ) {
      return;
    }
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, [poll.expires_at, poll.closed, honoursClosed, honoursExpiry]);

  const closed = isPollClosed(poll, now, source, capabilities);
  const expired = isPollExpired(poll, now, source, capabilities);
  const votedOptions = useMemo(
    () => selectedOptionIds(poll, currentUserId),
    [poll, currentUserId],
  );
  const votedKey = votedOptions.join("|");
  // The draft ballot follows the server ballot when it changes, but survives
  // unrelated re-renders so a multi-choice edit is not clobbered.
  useEffect(() => {
    setSelected(votedOptions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poll.id, currentUserId, votedKey]);
  const alreadyVoted = hasVoted(poll, currentUserId);
  const tally = useMemo(() => pollTally(poll), [poll]);
  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const total of tally.counts) map[total.option_id] = total.count;
    return map;
  }, [tally]);
  const total = tally.total;
  const partial = tally.partial;
  const votersByOption = useMemo(
    () => pollVotersByOption(poll, directory),
    [poll, directory],
  );
  const hasVoterNames = poll.options.some((option) =>
    (votersByOption[option.id] ?? []).some((voter) => Boolean(voter.name)),
  );
  const canViewVotes = pollKnownVoterCount(votersByOption) > 0;
  const unknownVoter = t("poll.anonymous");
  const effectiveChatId = chatId ?? message.chat_id;
  const avatarEnabled =
    Boolean(effectiveChatId) && sourceHasProfilePhotos(source);

  // A past ballot is replaceable (the network moves it on a new tap and an
  // empty ballot retracts it). Only a closed, expired, disabled or unsupported
  // poll is read-only.
  const canVote =
    !disabled &&
    canCastPollVote(
      poll,
      capabilities,
      currentUserId,
      source,
      now,
      accountBacked,
    );
  const sourceLabel = SOURCE_LABELS[source];
  const displayState = pollVoteDisplayState(poll, {
    canVote,
    voted: alreadyVoted,
    now,
    source,
    capabilities,
  });
  const acceptingVotes = canVote;
  const settledVoted = alreadyVoted;
  const resultsOnly = displayState === "readonly" && !closed;
  const changed = !sameBallot(selected, votedOptions);
  const removing = votedOptions.length > 0 && selected.length === 0;
  const instant = acceptingVotes && poll.native && !poll.multiple;
  const showSubmit = acceptingVotes && !instant && changed;
  const statusLabel = pollStatusLabel(poll, now, source, capabilities);
  const localizedStatusLabel =
    statusLabel === "Closed"
      ? t("poll.statusClosed")
      : statusLabel === "Expired"
        ? t("poll.statusExpired")
        : statusLabel === "Native poll"
          ? t("poll.statusNative")
          : t("poll.statusLocal");
  const votesLabel =
    total === 1
      ? t("poll.votesOne", { count: total })
      : t("poll.votesMany", { count: total });
  const choiceLabel = poll.multiple
    ? t("poll.multipleChoice")
    : t("poll.singleChoice");

  // The card lives inside a bubble. Bind its ink/surface to the bubble tokens
  // so it stays readable on incoming, outgoing and every appearance mode.
  const outgoing = message.direction === "outgoing";
  const bubbleTone = {
    "--poll-ink": outgoing
      ? "var(--color-bubble-out-ink)"
      : "var(--color-bubble-in-ink)",
    "--poll-soft": outgoing
      ? "var(--color-bubble-out-muted)"
      : "var(--color-bubble-in-muted)",
    "--poll-fill": outgoing
      ? "var(--color-bubble-out)"
      : "var(--color-bubble-in)",
    "--poll-accent": outgoing
      ? "var(--color-bubble-out-ink)"
      : "var(--color-signal)",
    "--poll-accent-ink": outgoing
      ? "var(--color-bubble-out)"
      : "var(--color-accent-ink)",
    "--poll-link": outgoing
      ? "var(--color-bubble-out-ink)"
      : "var(--color-signal)",
    "--poll-danger": outgoing
      ? "var(--color-bubble-out-danger)"
      : "var(--color-danger)",
  } as CSSProperties;
  const pollCardButton =
    "inline-flex min-h-11 select-none items-center justify-center gap-2 rounded-xl border px-3.5 text-xs font-medium transition-[color,background-color,border-color,transform] motion-reduce:transition-none active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--poll-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--poll-fill)] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100";

  function voteHint(): string {
    if (honoursClosed && poll.closed) return t("poll.hintClosed");
    if (expired) return t("poll.hintExpired");
    if (poll.native) {
      return supportsNativePollVoting(source, capabilities, accountBacked)
        ? t("poll.hintNative", { source: sourceLabel })
        : t("poll.hintNativeReadOnly", { source: sourceLabel });
    }
    return t("poll.hintLocal");
  }

  function toggle(optionId: string) {
    if (!canVote || pending || closing) return;
    setError(null);
    if (instant) {
      const next = ballotToSend(poll, selected, optionId, pending);
      if (next === null) return;
      const previous = selected;
      setSelected(next);
      void castVote(next, previous);
      return;
    }
    setSelected((current) => nextPollBallot(poll, current, optionId));
  }

  async function castVote(optionIds: string[], previous = votedOptions) {
    if (!canVote || pending || closing) return;
    if (sameBallot(optionIds, previous)) return;
    setPending(true);
    setError(null);
    setSelected(optionIds);
    try {
      await onVote(optionIds);
      setSelected(optionIds);
    } catch (cause) {
      const failure = pollVoteFailure(previous, cause, source);
      setSelected(failure.selected);
      setError(t(pollVoteErrorKey(cause, source)));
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

  async function sharePoll() {
    if (sharing) return;
    setSharing(true);
    try {
      const result = await shareOrCopy(
        buildPollSharePayload({
          poll,
          chatId: effectiveChatId,
          messageId: message.id,
          chatTitle,
          senderLabel,
        }),
      );
      if (result === "copied") setShareNotice("copied");
      else if (result === "failed") setShareNotice("failed");
      else setShareNotice(null);
    } finally {
      setSharing(false);
    }
  }

  useEffect(() => {
    if (!shareNotice) return;
    const timer = window.setTimeout(() => setShareNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [shareNotice]);

  const checked = selected;

  return (
    <div className="my-1 flex w-full min-w-0 flex-col gap-1.5" style={bubbleTone}>
      <p className="break-words text-[17px] font-bold leading-[22px] text-[color:var(--poll-ink)]">
        {poll.question}
      </p>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-micro leading-[15.4px] text-[color:var(--poll-soft)]">
        <span className="inline-flex items-center rounded-[6px] border border-[color:color-mix(in_srgb,var(--poll-ink)_28%,transparent)] px-1.5 py-0.5 font-medium text-[color:var(--poll-ink)]">
          {localizedStatusLabel}
        </span>
        {resultsOnly ? (
          <span>
            {t("poll.resultsOnly")}
          </span>
        ) : null}
        <span>{choiceLabel}</span>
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
      </div>

      <fieldset className="mt-0.5 space-y-1" disabled={!canVote || pending || closing}>
        <legend className="sr-only">{t("poll.options")}</legend>
        {poll.options.map((option) => {
          const count = counts[option.id] ?? 0;
          const countLabel = pollCountLabel(count, tally);
          const checkedNow = checked.includes(option.id);
          const isMine = votedOptions.includes(option.id);
          const entries = votersByOption[option.id] ?? [];
          const optionClass = [
            "group flex min-h-11 items-center gap-2.5 rounded-[12px] px-2 py-2 transition-[background-color,opacity] duration-150 motion-reduce:transition-none",
            acceptingVotes ? "cursor-pointer active:opacity-75" : "cursor-default",
            checkedNow
              ? "bg-[color-mix(in_srgb,var(--poll-ink)_14%,transparent)]"
              : acceptingVotes
                ? "hover:bg-[color-mix(in_srgb,var(--poll-ink)_8%,transparent)]"
                : "",
          ]
            .filter(Boolean)
            .join(" ");
          const markerClass = [
            "grid h-5 w-5 shrink-0 place-items-center border-[1.5px] transition-colors",
            poll.multiple ? "rounded-[6px]" : "rounded-full",
            "peer-focus-visible:ring-2 peer-focus-visible:ring-[color:var(--poll-accent)] peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-[color:var(--poll-fill)]",
            acceptingVotes
              ? checkedNow
                ? "border-[color:var(--poll-accent)] bg-[color:var(--poll-accent)] text-[color:var(--poll-accent-ink)]"
                : "border-[color:var(--poll-accent)] bg-transparent text-transparent group-hover:border-[color:var(--poll-ink)]"
              : settledVoted && checkedNow
                ? "border-[color:var(--poll-accent)] bg-[color:var(--poll-accent)] text-[color:var(--poll-accent-ink)]"
                : "border-[color:var(--color-edge)] bg-transparent text-transparent",
          ].join(" ");
          const optionTextClass = [
            "block break-words text-message leading-[21px] text-[color:var(--poll-ink)]",
            checkedNow ? "font-bold" : "font-semibold",
          ].join(" ");
          return (
            <label key={option.id} className={optionClass}>
              <input
                type={poll.multiple ? "checkbox" : "radio"}
                name={`poll-${poll.id}`}
                value={option.id}
                checked={checkedNow}
                onChange={() => toggle(option.id)}
                disabled={!canVote || pending || closing}
                className="peer sr-only"
              />
              <span aria-hidden="true" className={markerClass}>
                {checkedNow ? <CheckIcon className="h-3 w-3" /> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className={optionTextClass}>
                  {option.text}
                  {settledVoted && isMine && checkedNow ? (
                    <span className="ml-2 inline-block rounded-[6px] border border-[color:color-mix(in_srgb,var(--poll-ink)_28%,transparent)] px-1 py-0.5 align-middle text-micro font-medium leading-none text-[color:var(--poll-link)]">
                      {t("poll.yourVote")}
                    </span>
                  ) : null}
                </span>
                {entries.length === 0 && poll.anonymous && count > 0 ? (
                  <span className="mt-1 block text-micro leading-[15.4px] text-[color:var(--poll-soft)]">
                    {t("poll.anonymousVotes")}
                  </span>
                ) : null}
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {entries.length > 0 ? (
                  <span
                    className="flex items-center"
                    aria-hidden="true"
                    title={entries
                      .slice(0, 3)
                      .map((voter) => voter.name ?? unknownVoter)
                      .join(", ")}
                  >
                    {entries.slice(0, 3).map((voter, index) => {
                      const label = voter.name ?? unknownVoter;
                      return (
                        <span
                          key={voter.key}
                          className={[
                            "block h-6 w-6 overflow-hidden rounded-full border-2 border-[color:var(--poll-fill)] bg-[color:var(--poll-fill)]",
                            index > 0 ? "-ml-[7px]" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        >
                          <Avatar
                            name={label}
                            size={20}
                            chatId={effectiveChatId}
                            senderId={voter.id}
                            enabled={avatarEnabled && Boolean(voter.id)}
                          />
                        </span>
                      );
                    })}
                  </span>
                ) : null}
                <span
                  className={[
                    "min-w-[15px] text-right text-[15px] font-bold leading-none tabular-nums",
                    count > 0
                      ? "text-[color:var(--poll-ink)]"
                      : "text-[color:var(--poll-soft)]",
                  ].join(" ")}
                >
                  {countLabel}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>

      {settledVoted ? (
        <p className="inline-flex items-center gap-1.5 text-micro leading-[15.4px] text-[color:var(--poll-soft)]">
          <CheckIcon className="h-3 w-3" />
          {t("poll.youVoted")}
        </p>
      ) : null}

      <div className="mt-0.5 flex min-h-[18px] flex-wrap items-center justify-between gap-2">
        {canViewVotes ? (
          <button
            type="button"
            onClick={() => setVotesOpen(true)}
            aria-haspopup="dialog"
            className="-mx-1 inline-flex min-h-11 items-center gap-0.5 rounded-[6px] px-1 text-[15px] font-medium leading-5 text-[color:var(--poll-link)] transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--poll-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--poll-fill)]"
          >
            {votesLabel}
            <span aria-hidden="true">›</span>
          </button>
        ) : (
          <span className="text-meta leading-[18px] text-[color:var(--poll-soft)]">
            {votesLabel}
          </span>
        )}
        <span className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-micro leading-[15.4px] text-[color:var(--poll-soft)]">
          {honoursExpiry && poll.expires_at && !(honoursClosed && poll.closed) ? (
            <span>
              {expired
                ? t("poll.statusExpired")
                : t("poll.closes", {
                    time: formatExpiry(poll.expires_at, locale, t("poll.soon")),
                  })}
            </span>
          ) : null}
          <span>{voteHint()}</span>
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {showSubmit ? (
          <button
            type="button"
            onClick={() => void castVote(selected, votedOptions)}
            disabled={pending || closing || !changed}
            className={`${pollCardButton} border-[color:color-mix(in_srgb,var(--poll-ink)_70%,transparent)] bg-transparent text-[color:var(--poll-ink)] hover:bg-[color:color-mix(in_srgb,var(--poll-ink)_10%,transparent)]`}
          >
            {pending
              ? t("poll.recording")
              : removing
                ? t("poll.removeVote")
                : t("poll.vote")}
          </button>
        ) : null}
        {canClose &&
        canClosePoll(poll, capabilities, true, now, source) &&
        !closed ? (
          <button
            type="button"
            onClick={() => setCloseOpen(true)}
            disabled={closing}
            className={`${pollCardButton} border-transparent bg-transparent text-[color:var(--poll-soft)] hover:bg-[color-mix(in_srgb,var(--poll-ink)_10%,transparent)] hover:text-[color:var(--poll-ink)]`}
          >
            {closing ? t("poll.closing") : t("poll.close")}
          </button>
        ) : null}
        {closed ? (
          <span className="text-micro leading-[15.4px] text-[color:var(--poll-soft)]">
            {t("poll.closed")}
          </span>
        ) : null}
        <button
          type="button"
          onClick={() => void sharePoll()}
          disabled={sharing}
          aria-label={t("share.poll")}
          title={t("share.poll")}
          className={`${pollCardButton} border-transparent bg-transparent text-[color:var(--poll-soft)] hover:bg-[color:color-mix(in_srgb,var(--poll-ink)_10%,transparent)] hover:text-[color:var(--poll-ink)]`}
        >
          <ShareIcon className="h-4 w-4 shrink-0" />
          {t("common.share")}
        </button>
      </div>

      {error ? (
        <p
          role="alert"
          className="text-micro leading-[15.4px] text-[color:var(--poll-danger)]"
        >
          {error}
        </p>
      ) : null}

      {shareNotice ? (
        <p
          role={shareNotice === "failed" ? "alert" : "status"}
          className={`text-micro leading-[15.4px] ${
            shareNotice === "failed"
              ? "text-[color:var(--poll-danger)]"
              : "text-[color:var(--poll-soft)]"
          }`}
        >
          {shareNotice === "failed"
            ? t("share.failed")
            : t("share.copied")}
        </p>
      ) : null}

      <PollVotesSheet
        open={votesOpen}
        onClose={() => setVotesOpen(false)}
        poll={poll}
        counts={counts}
        chatId={effectiveChatId}
        directory={directory}
        source={source}
      />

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
