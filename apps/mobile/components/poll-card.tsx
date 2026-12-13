//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { Capabilities, ChatSource, Poll } from "@/lib/types";
import {
  canClosePoll,
  pollPercent,
  pollTotals,
  pollVoteCount,
  selectedPollOptions,
  votersForOption,
} from "@/lib/beta";
import {
  pollFooter,
  pollHint,
  pollPrompt,
  pollVoteAffordance,
} from "@/lib/poll-text";
import { isOfflineNotice } from "@/lib/offline";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Icon } from "./ui/icons";

interface PollCardProps {
  poll: Poll;
  userId: string;
  capabilities: Capabilities;
  source: ChatSource;
  isMine: boolean;
  busy?: boolean;
  /** Awaited so the card can show progress and roll back a failed tap. */
  onVote: (optionIds: string[]) => void | Promise<void>;
  onClose: () => void;
}

/** A short line inside the card; the caller throws the human-readable reason. */
function voteErrorText(cause: unknown): string {
  const message = cause instanceof Error ? cause.message.trim() : "";
  return message || "Your vote was not saved.";
}

export function PollCard({
  poll,
  userId,
  capabilities,
  source,
  isMine,
  busy = false,
  onVote,
  onClose,
}: PollCardProps) {
  const mine = useMemo(() => selectedPollOptions(poll, userId), [poll, userId]);
  const [selected, setSelected] = useState<string[]>(mine);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelected(mine);
  }, [mine.join(",")]);

  const totals = pollTotals(poll);
  const totalVotes = pollVoteCount(poll);
  // One of three looks: an offer to vote, a settled ballot, or results only.
  const affordance = pollVoteAffordance(poll, capabilities, userId, source);
  const acceptingVotes = affordance === "vote";
  const settled = affordance === "settled";
  const canClose = canClosePoll(poll, capabilities, isMine);
  const hint = pollHint(poll, affordance);
  const submitting = pending || busy;
  // A native single-choice poll is one tap, like the network's own app. The
  // others keep an explicit submit so a multi-select can be finished.
  const instant = acceptingVotes && poll.native && !poll.multiple;

  async function cast(optionIds: string[], previous: string[]) {
    if (!acceptingVotes || submitting || optionIds.length === 0) return;
    setError(null);
    setPending(true);
    try {
      await onVote(optionIds);
    } catch (cause) {
      setSelected(previous);
      setError(voteErrorText(cause));
    } finally {
      setPending(false);
    }
  }

  function press(optionId: string) {
    if (!acceptingVotes || submitting) return;
    if (!instant) {
      setSelected((current) => {
        if (!poll.multiple) return current.includes(optionId) ? [] : [optionId];
        return current.includes(optionId)
          ? current.filter((id) => id !== optionId)
          : [...current, optionId];
      });
      return;
    }
    const previous = selected;
    setSelected([optionId]);
    void cast([optionId], previous);
  }

  return (
    <View style={styles.poll}>
      <AppText variant="body" color={colors.ink} style={styles.question}>
        {poll.question}
      </AppText>

      {acceptingVotes ? (
        <AppText variant="micro" color={colors.muted}>
          {pollPrompt(poll)}
        </AppText>
      ) : null}

      <View style={styles.options}>
        {poll.options.map((option) => {
          const count = totals.find((total) => total.option_id === option.id)?.count ?? 0;
          const percent = pollPercent(count, totalVotes);
          const checked = selected.includes(option.id);
          const voters = votersForOption(poll, option.id);
          return (
            <Pressable
              key={option.id}
              onPress={() => press(option.id)}
              disabled={!acceptingVotes || submitting}
              accessibilityRole={poll.multiple ? "checkbox" : "radio"}
              accessibilityState={{ checked, disabled: !acceptingVotes || submitting }}
              accessibilityLabel={`${option.text}. ${count} votes.${
                checked ? (settled ? " Your vote." : " Selected.") : ""
              }`}
              style={({ pressed }) => [
                styles.option,
                pressed && acceptingVotes ? { opacity: 0.75 } : null,
              ]}
            >
              <View style={styles.barTrack} pointerEvents="none">
                <View style={[styles.barFill, { width: `${percent}%` }]} />
              </View>
              <View style={styles.optionTop}>
                <View
                  style={[
                    styles.check,
                    poll.multiple ? styles.checkSquare : styles.checkRound,
                    affordance === "vote" ? styles.checkActive : null,
                    settled ? styles.checkSettled : null,
                    affordance === "read_only" ? styles.checkReadOnly : null,
                    checked && acceptingVotes ? styles.checkOnActive : null,
                    checked && settled ? styles.checkOnSettled : null,
                  ]}
                >
                  {checked ? (
                    <Icon
                      name="check"
                      size={10}
                      color={
                        acceptingVotes
                          ? colors.accentInk
                          : settled
                            ? colors.ground
                            : colors.muted
                      }
                    />
                  ) : null}
                </View>
                <AppText
                  variant="body"
                  color={colors.ink}
                  style={[styles.optionText, checked ? styles.optionTextChecked : null]}
                  numberOfLines={3}
                >
                  {option.text}
                </AppText>
                <AppText variant="micro" color={colors.muted}>
                  {count}
                  {totalVotes > 0 ? ` · ${percent}%` : ""}
                </AppText>
              </View>
              {settled && checked ? (
                <AppText variant="micro" color={colors.mutedStrong} style={styles.yourVote}>
                  Your vote
                </AppText>
              ) : null}
              {voters.length > 0 ? (
                <AppText variant="micro" numberOfLines={1} style={styles.voters}>
                  {voters
                    .map((vote) => vote.voter_name)
                    .filter(Boolean)
                    .slice(0, 4)
                    .join(", ")}
                  {voters.length > 4 ? ` +${voters.length - 4}` : ""}
                </AppText>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      <View style={styles.footer}>
        <AppText variant="micro" color={colors.muted}>
          {pollFooter(poll, totalVotes)}
        </AppText>
        {submitting ? (
          <AppText variant="micro" color={colors.muted}>
            Saving…
          </AppText>
        ) : hint ? (
          <AppText variant="micro" color={colors.muted}>
            {hint}
          </AppText>
        ) : null}
      </View>

      {error ? (
        <AppText
          variant="micro"
          color={isOfflineNotice(error) ? colors.moss : colors.danger}
        >
          {error}
        </AppText>
      ) : null}

      {acceptingVotes && !instant && selected.length > 0 ? (
        <TextButton
          color={colors.ink}
          disabled={submitting}
          style={styles.action}
          onPress={() => void cast(selected, selected)}
          accessibilityLabel="Vote"
        >
          {submitting ? "Saving…" : "Vote"}
        </TextButton>
      ) : null}

      {canClose ? (
        <TextButton
          onPress={onClose}
          disabled={busy}
          color={colors.moss}
          style={styles.action}
          accessibilityLabel="Close poll"
        >
          {busy ? "Closing…" : "Close poll"}
        </TextButton>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  poll: { gap: 5, paddingTop: 1 },
  question: { fontFamily: fonts.uiMedium, fontSize: 16, lineHeight: 21 },
  options: { gap: 2, marginTop: 1 },
  // Options are rows on the bubble, not boxes: the result bar is the only fill,
  // so a poll never reads as a form inside the message.
  option: {
    paddingVertical: 6,
    paddingHorizontal: 7,
    borderRadius: 8,
    overflow: "hidden",
    gap: 2,
  },
  barTrack: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
  // A white wash has to read on the raised incoming bubble and the tinted
  // outgoing one, so it cannot be a palette surface colour.
  barFill: { height: "100%", backgroundColor: colors.rule },
  optionTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  optionText: { flex: 1, fontSize: 14, lineHeight: 19 },
  optionTextChecked: { fontFamily: fonts.uiMedium },
  check: {
    width: 15,
    height: 15,
    borderWidth: 1,
    borderColor: colors.edge,
    alignItems: "center",
    justifyContent: "center",
  },
  checkSquare: { borderRadius: 3 },
  checkRound: { borderRadius: 8 },
  // Open: the accent ring is the invitation, and the fill is the tick.
  checkActive: { borderWidth: 1.5, borderColor: colors.accent },
  checkOnActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  // Settled: the same tick in neutral ink — history, not a control.
  checkSettled: { borderColor: colors.muted },
  checkOnSettled: {
    backgroundColor: colors.mutedStrong,
    borderColor: colors.mutedStrong,
  },
  // Results only: hollow and muted, never an empty accent ring.
  checkReadOnly: { borderColor: colors.ruleStrong },
  yourVote: { paddingLeft: 23 },
  voters: { paddingLeft: 23 },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
    minHeight: 18,
  },
  action: { alignSelf: "flex-start" },
});
