import { useReducedMotion } from "@/lib/reduced-motion";
//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";;

import type { Capabilities, ChatSource, Poll } from "@/lib/types";
import {
  canClosePoll,
  pollPercent,
  selectedPollOptions,
  votersForOption,
} from "@/lib/beta";
import { pollVoteFailure } from "@/lib/poll-error";
import { ballotToSend, nextPollBallot, sameBallot } from "@/lib/poll-select";
import {
  pollCountLabel,
  pollFooter,
  pollHint,
  pollPrompt,
  pollTally,
  pollVoteAffordance,
  pollVoterLabel,
  pollVoterSummary,
} from "@/lib/poll-text";
import { isOfflineNotice } from "@/lib/offline";
import { useI18n } from "@/lib/i18n";
import { motion } from "@/lib/motion";
import { radius, createStyles, useThemeVersion, colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Icon } from "./ui/icons";
import { Sheet } from "./ui/sheet";
import { SenderAvatar } from "./chat-avatar";

interface PollCardProps {
  poll: Poll;
  userId: string;
  capabilities: Capabilities;
  source: ChatSource;
  /** The chat has an account that can cast a native poll ballot. */
  accountBacked?: boolean;
  isMine: boolean;
  /** The chat the poll lives in, used for voter avatars in the votes sheet. */
  chatId?: string;
  busy?: boolean;
  /** Awaited so the card can show progress and roll back a failed tap. */
  onVote: (optionIds: string[]) => void | Promise<void>;
  onClose: () => void;
}

export function PollCard({
  poll,
  userId,
  capabilities,
  source,
  accountBacked = false,
  isMine,
  chatId,
  busy = false,
  onVote,
  onClose,
}: PollCardProps) {
  useThemeVersion();
  const { t } = useI18n();
  const mine = useMemo(() => selectedPollOptions(poll, userId), [poll, userId]);
  const [selected, setSelected] = useState<string[]>(mine);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [votesOpen, setVotesOpen] = useState(false);

  useEffect(() => {
    setSelected(mine);
  }, [mine.join(",")]);

  const tally = pollTally(poll);
  const totalVotes = tally.total;
  const votersByOption = new Map(
    poll.options.map((option) => [
      option.id,
      votersForOption(poll, option.id),
    ]),
  );
  const knownVoters = new Set(
    [...votersByOption.values()].flatMap((list) => list.map((voter) => voter.id)),
  ).size;
  // Open the sheet whenever at least one voter is known — anonymous polls
  // included; a voter without a name renders under the fallback label.
  const canViewVotes = knownVoters > 0;
  // One of three looks: an offer to vote, a settled ballot that can still be
  // changed or taken back, or results only.
  const affordance = pollVoteAffordance(
    poll,
    capabilities,
    userId,
    source,
    undefined,
    accountBacked,
  );
  const acceptingVotes = affordance !== "read_only";
  const settled = affordance === "settled";
  const canClose = canClosePoll(poll, capabilities, isMine);
  const hint = pollHint(poll, affordance);
  const submitting = pending || busy;
  // A native single-choice poll is one tap, like the network's own app. The
  // others keep an explicit submit so a multi-select can be finished.
  const instant = acceptingVotes && poll.native && !poll.multiple;
  const changed = !sameBallot(selected, mine);
  const removing = mine.length > 0 && selected.length === 0;

  async function cast(optionIds: string[], previous: string[]) {
    if (!acceptingVotes || submitting) return;
    setError(null);
    setPending(true);
    try {
      await onVote(optionIds);
    } catch (cause) {
      // Put the previous ballot back so the card never shows a selection the
      // server refused, then explain the reason inline.
      const failure = pollVoteFailure(previous, cause, source);
      setSelected(failure.selected);
      setError(failure.error);
    } finally {
      setPending(false);
    }
  }

  function press(optionId: string) {
    if (!acceptingVotes || submitting) return;
    if (!instant) {
      setSelected((current) => nextPollBallot(poll, current, optionId));
      return;
    }
    // A ballot is a replacement, not an addition, so the tap sends the whole
    // new selection — and an empty one when the current option is tapped again.
    const next = ballotToSend(poll, selected, optionId, submitting);
    if (next === null) return;
    const previous = selected;
    setSelected(next);
    void cast(next, previous);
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
          const count = tally.counts.find((total) => total.option_id === option.id)?.count ?? 0;
          const percent = tally.known ? pollPercent(count, totalVotes) : 0;
          const checked = selected.includes(option.id);
          const voters = votersByOption.get(option.id) ?? [];
          const voterSummary = pollVoterSummary(voters, t("poll.unknownVoter"));
          return (
            <Pressable
              key={option.id}
              onPress={() => press(option.id)}
              disabled={!acceptingVotes || submitting}
              accessibilityRole={poll.multiple ? "checkbox" : "radio"}
              accessibilityState={{ checked, disabled: !acceptingVotes || submitting }}
              accessibilityLabel={t("poll.voteA11y", {
                option: option.text,
                count: tally.known
                  ? t(count === 1 ? "poll.voteOne" : "poll.voteOther", { count })
                  : t("poll.noVotesShort"),
                vote: checked
                  ? acceptingVotes
                    ? t("poll.optionYourVoteChange")
                    : t("poll.optionYourVote")
                  : "",
              })}
              accessibilityHint={
                acceptingVotes ? t("poll.optionHint") : undefined
              }
              style={({ pressed }) => [
                styles.option,
                pressed && acceptingVotes ? { opacity: 0.75 } : null,
              ]}
            >
              <PollBar percent={percent} />
              <View style={styles.optionTop}>
                <View
                  style={[
                    styles.check,
                    poll.multiple ? styles.checkSquare : styles.checkRound,
                    acceptingVotes ? styles.checkActive : null,
                    affordance === "read_only" ? styles.checkReadOnly : null,
                    checked && acceptingVotes ? styles.checkOnActive : null,
                  ]}
                >
                  {checked ? (
                    <Icon
                      name="check"
                      size={10}
                      color={acceptingVotes ? colors.accentInk : colors.muted}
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
                <AppText
                  variant="micro"
                  color={colors.muted}
                  style={styles.optionCount}
                >
                  {pollCountLabel(count, tally)}
                  {tally.known && totalVotes > 0 ? ` · ${percent}%` : ""}
                </AppText>
              </View>
              {checked && settled ? (
                <AppText variant="micro" color={colors.mutedStrong} style={styles.yourVote}>
                  {t("poll.yourVote")}
                </AppText>
              ) : null}
              {voters.length > 0 ? (
                <AppText variant="micro" numberOfLines={1} style={styles.voters}>
                  {voterSummary.labels.join(", ")}
                  {voterSummary.extra > 0 ? ` +${voterSummary.extra}` : ""}
                </AppText>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      {canViewVotes ? (
        <TextButton
          color={colors.moss}
          style={styles.action}
          onPress={() => setVotesOpen(true)}
          accessibilityLabel={t("poll.viewVotes")}
        >
          {t("poll.viewVotes")}
        </TextButton>
      ) : null}

      <View style={styles.footer}>
        <AppText variant="micro" color={colors.muted}>
          {pollFooter(poll, tally)}
        </AppText>
        {submitting ? (
          <AppText variant="micro" color={colors.muted}>
            {t("poll.saving")}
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

      {acceptingVotes && !instant && changed ? (
        <TextButton
          color={colors.ink}
          disabled={submitting}
          style={styles.action}
          onPress={() => void cast(selected, mine)}
          accessibilityLabel={removing ? t("poll.removeVote") : t("poll.vote")}
        >
          {submitting
            ? t("poll.saving")
            : removing
              ? t("poll.removeVote")
              : t("poll.vote")}
        </TextButton>
      ) : null}

      {canClose ? (
        <TextButton
          onPress={onClose}
          disabled={busy}
          color={colors.moss}
          style={styles.action}
          accessibilityLabel={t("poll.close")}
        >
          {busy ? t("poll.closing") : t("poll.close")}
        </TextButton>
      ) : null}

      <Sheet
        visible={votesOpen}
        onClose={() => setVotesOpen(false)}
        maxHeightRatio={0.72}
        header={
          <View style={styles.votesHeader}>
            <AppText variant="title">{t("poll.votesTitle")}</AppText>
            <AppText variant="micro" color={colors.muted} numberOfLines={2}>
              {poll.question}
            </AppText>
          </View>
        }
      >
        {poll.options.map((option) => {
          const voters = votersByOption.get(option.id) ?? [];
          if (voters.length === 0) return null;
          const count =
            tally.counts.find((total) => total.option_id === option.id)?.count ?? 0;
          return (
            <View key={option.id} style={styles.votesGroup}>
              <View style={styles.votesGroupTop}>
                <AppText
                  variant="body"
                  style={styles.votesOption}
                  numberOfLines={2}
                >
                  {option.text}
                </AppText>
                <AppText variant="micro" color={colors.muted}>
                  {pollCountLabel(count, tally)}
                </AppText>
              </View>
              {voters.map((voter) => {
                const label = pollVoterLabel(voter, t("poll.unknownVoter"));
                return (
                  <View key={voter.id} style={styles.voterRow}>
                    <SenderAvatar
                      chatId={chatId ?? ""}
                      senderId={voter.id}
                      title={label}
                      size={26}
                      enabled={chatId !== undefined}
                      enlarge={false}
                    />
                    <AppText
                      variant="meta"
                      style={styles.voterName}
                      numberOfLines={1}
                    >
                      {label}
                    </AppText>
                  </View>
                );
              })}
            </View>
          );
        })}
      </Sheet>
    </View>
  );
}

/**
 * The result bar grows with a transform instead of a width change, so a vote
 * never re-lays-out the option row. It is anchored left and settles quickly.
 */
function PollBar({ percent }: { percent: number }) {
  useThemeVersion();
  const reduced = useReducedMotion();
  const scale = useSharedValue(percent / 100);

  useEffect(() => {
    const next = percent / 100;
    scale.value = reduced
      ? next
      : withTiming(next, {
          duration: motion.duration.base,
          easing: motion.easing.out,
        });
  }, [percent, reduced, scale]);

  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: scale.value }],
  }));

  return (
    <View style={styles.barTrack} pointerEvents="none">
      <Animated.View style={[styles.barFill, fillStyle]} />
    </View>
  );
}

const styles = createStyles(() => ({
  // The bubble pins the width; the card always takes all of it.
  poll: { gap: 5, paddingTop: 1, alignSelf: "stretch" },
  question: { fontFamily: fonts.uiMedium, fontSize: 16, lineHeight: 21 },
  options: { gap: 2, marginTop: 1 },
  // Options are rows on the bubble, not boxes: the result bar is the only fill,
  // so a poll never reads as a form inside the message.
  option: {
    paddingVertical: 6,
    paddingHorizontal: 7,
    borderRadius: radius.small,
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
  barFill: {
    width: "100%",
    height: "100%",
    backgroundColor: colors.rule,
    transformOrigin: "left",
  },
  optionTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  optionText: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 19 },
  optionTextChecked: { fontFamily: fonts.uiMedium },
  // The count stays on the right edge and never gets squeezed by a long option.
  optionCount: { flexShrink: 0 },
  check: {
    width: 15,
    height: 15,
    borderWidth: 1,
    borderColor: colors.edge,
    alignItems: "center",
    justifyContent: "center",
  },
  checkSquare: { borderRadius: radius.extraSmall },
  checkRound: { borderRadius: radius.small },
  // Open: the accent ring is the invitation, and the fill is the tick.
  checkActive: { borderWidth: 1.5, borderColor: colors.accent },
  checkOnActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  // A settled ballot is still a control (a tap moves or clears it), so it keeps
  // the same tick; the "Your vote" label is what says the tap already counts.
  // Results only: hollow and muted, never an empty accent ring.
  checkReadOnly: { borderColor: colors.ruleStrong },
  yourVote: { paddingLeft: 23 },
  voters: { paddingLeft: 23 },
  votesHeader: { gap: 3, paddingTop: 2 },
  votesGroup: { gap: 7 },
  votesGroupTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  votesOption: { flex: 1, minWidth: 0 },
  voterRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  voterName: { flex: 1, minWidth: 0 },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
    minHeight: 18,
  },
  action: { alignSelf: "flex-start" },
}));
