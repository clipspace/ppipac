import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { Capabilities, ChatSource, Poll } from "@/lib/types";
import {
  canCastPollVote,
  canClosePoll,
  canVoteInPoll,
  pollExpiryLabel,
  pollExpired,
  pollPercent,
  pollTotals,
  pollVoteCount,
  selectedPollOptions,
  sourceLabel,
  votersForOption,
} from "@/lib/beta";
import { colors, fonts, layout } from "@/lib/theme";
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
  onVote: (optionIds: string[]) => void;
  onClose: () => void;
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

  useEffect(() => {
    setSelected(mine);
  }, [mine.join(",")]);

  const totals = pollTotals(poll);
  const totalVotes = pollVoteCount(poll);
  const voted = mine.length > 0;
  // canVoteInPoll still describes the source; canCastPollVote also respects the
  // one-vote-per-user rule enforced by the beta server.
  const acceptingVotes = canCastPollVote(poll, capabilities, userId);
  const sourceCanVote = canVoteInPoll(poll, capabilities);
  const canClose = canClosePoll(poll, capabilities, isMine);
  const closed = poll.closed || pollExpired(poll);

  function toggle(optionId: string) {
    if (!acceptingVotes || busy) return;
    setSelected((current) => {
      if (!poll.multiple) return current.includes(optionId) ? [] : [optionId];
      return current.includes(optionId)
        ? current.filter((id) => id !== optionId)
        : [...current, optionId];
    });
  }

  return (
    <View style={styles.card}>
      <View style={styles.kicker}>
        <AppText variant="micro" color={colors.ink} style={styles.kickerText}>
          {poll.native ? "Native poll" : "ppipac poll"}
        </AppText>
        <AppText variant="micro">
          {poll.multiple ? "Multiple choice" : "One choice"}
          {poll.anonymous ? " · anonymous" : ""}
        </AppText>
      </View>

      <AppText variant="reading" style={styles.question}>
        {poll.question}
      </AppText>

      <View style={styles.options}>
        {poll.options.map((option) => {
          const count = totals.find((total) => total.option_id === option.id)?.count ?? 0;
          const percent = pollPercent(count, totalVotes);
          const checked = selected.includes(option.id);
          const voters = votersForOption(poll, option.id);
          return (
            <Pressable
              key={option.id}
              onPress={() => toggle(option.id)}
              disabled={!acceptingVotes || busy}
              accessibilityRole={poll.multiple ? "checkbox" : "radio"}
              accessibilityState={{ checked, disabled: !acceptingVotes || busy }}
              accessibilityLabel={`${option.text}. ${count} votes.${checked ? " Selected." : ""}`}
              style={({ pressed }) => [
                styles.option,
                checked ? styles.optionChecked : null,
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
                    checked ? styles.checkOn : null,
                  ]}
                >
                  {checked ? <Icon name="check" size={10} color={colors.paper} /> : null}
                </View>
                <AppText
                  variant="body"
                  color={colors.ink}
                  style={[styles.optionText, checked ? styles.optionTextChecked : null]}
                  numberOfLines={3}
                >
                  {option.text}
                </AppText>
                <AppText variant="micro" color={colors.ink}>
                  {count}
                  {totalVotes > 0 ? ` · ${percent}%` : ""}
                </AppText>
              </View>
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

      <View style={styles.metaRow}>
        <AppText variant="micro">
          {totalVotes} {totalVotes === 1 ? "vote" : "votes"} · {pollExpiryLabel(poll)}
        </AppText>
        {poll.native ? (
          <AppText variant="micro" color={colors.moss}>
            Vote in {sourceLabel(source)}
          </AppText>
        ) : null}
      </View>

      {acceptingVotes && selected.length > 0 ? (
        <TextButton
          color={colors.ink}
          disabled={busy}
          onPress={() => onVote(selected)}
          accessibilityLabel="Vote"
        >
          {busy ? "Saving…" : "Vote"}
        </TextButton>
      ) : null}

      {voted && !poll.native ? (
        <AppText variant="micro" color={colors.moss}>
          Your vote is recorded. This beta stores one vote per person, so it cannot
          be changed here.
        </AppText>
      ) : null}

      {!sourceCanVote && !closed && !poll.native && !voted ? (
        <AppText variant="micro">
          This source can show the poll but not cast a vote from ppipac.
        </AppText>
      ) : null}

      {canClose ? (
        <TextButton
          onPress={onClose}
          disabled={busy}
          color={colors.moss}
          accessibilityLabel="Close poll"
        >
          {busy ? "Closing…" : "Close poll"}
        </TextButton>
      ) : null}

      {poll.native ? (
        <AppText variant="micro" color={colors.moss}>
          Native polls collect votes on {sourceLabel(source)}. A bot cannot vote as
          you, so ppipac only shows the result here.
        </AppText>
      ) : (
        <AppText variant="micro" color={colors.moss}>
          Local poll: votes are stored in ppipac and the bridge posts a readable
          summary to the chat.
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 8,
    paddingVertical: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.rule,
    marginTop: 4,
  },
  kicker: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  kickerText: { fontFamily: fonts.uiMedium, letterSpacing: 0.2 },
  question: { fontSize: 16, lineHeight: 24 },
  options: { gap: 2 },
  option: {
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
    overflow: "hidden",
    gap: 2,
  },
  optionChecked: { borderColor: colors.edge },
  barTrack: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
  barFill: { height: "100%", backgroundColor: colors.wash },
  optionTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  optionText: { flex: 1, fontSize: 14, lineHeight: 20 },
  optionTextChecked: { fontFamily: fonts.uiMedium },
  check: {
    width: 15,
    height: 15,
    borderWidth: 1,
    borderColor: colors.edge,
    alignItems: "center",
    justifyContent: "center",
  },
  checkSquare: { borderRadius: 1 },
  checkRound: { borderRadius: 8 },
  checkOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  voters: { paddingLeft: 23 },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
    minHeight: layout.touch,
  },
});
