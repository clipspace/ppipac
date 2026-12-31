//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { Capabilities, ChatSource, Poll } from "@/lib/types";
import { selectedPollOptions, votersForOption } from "@/lib/beta";
import { pollVoteFailure } from "@/lib/poll-error";
import { ballotToSend, nextPollBallot, sameBallot } from "@/lib/poll-select";
import {
  pollCardState,
  pollChoiceShape,
  pollCountLabel,
  pollOptionRows,
  pollPrompt,
  pollTally,
  pollVoterLabel,
  pollVotesLabel,
  pollVotesLinkLabel,
  type PollNameLookup,
} from "@/lib/poll-text";
import { isOfflineNotice } from "@/lib/offline";
import { useI18n } from "@/lib/i18n";
import { colors, fonts, radius } from "@/lib/theme";
import { buildPollSharePayload, shareText } from "@/lib/share";
import { AppText } from "./ui/app-text";
import { IconButton, TextButton } from "./ui/button";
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
  /** Optional contact/participant lookup for voter initials and names. */
  directory?: PollNameLookup | null;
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
  directory,
  busy = false,
  onVote,
  onClose,
}: PollCardProps) {
  const { t } = useI18n();
  const mine = useMemo(() => selectedPollOptions(poll, userId), [poll, userId]);
  const [selected, setSelected] = useState<string[]>(mine);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [votesOpen, setVotesOpen] = useState(false);

  useEffect(() => {
    setSelected(mine);
  }, [mine.join(",")]);

  const tally = pollTally(poll);
  const shape = pollChoiceShape(poll);
  const unknownVoter = t("poll.unknownVoter");
  const rows = pollOptionRows(poll, tally, selected, unknownVoter, 3, directory);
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
  // changed or taken back, or results only, plus the source-aware close and
  // expiry state (WhatsApp native polls are always open and have no footer).
  const { affordance, acceptingVotes, canClose, hint, expiry } = pollCardState(
    poll,
    capabilities,
    userId,
    source,
    isMine,
    undefined,
    accountBacked,
  );
  const submitting = pending || busy;
  // A native single-choice poll is one tap, like the network's own app. The
  // others keep an explicit submit so a multi-select can be finished.
  const instant = acceptingVotes && poll.native && !poll.multiple;
  const changed = !sameBallot(selected, mine);
  const removing = mine.length > 0 && selected.length === 0;
  const bubbleColor = isMine ? colors.bubbleOut : colors.bubbleIn;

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

  async function sharePoll() {
    const payload = buildPollSharePayload({
      question: poll.question,
      options: rows.map((row) => ({
        text: row.text,
        count: tally.known ? row.count : null,
      })),
      title: t("poll.share"),
    });
    if (!payload) return;
    try {
      await shareText(payload);
      setShareError(null);
    } catch {
      setShareError(t("share.failed"));
    }
  }

  return (
    <View style={styles.poll}>
      <AppText variant="body" color={colors.ink} style={styles.question}>
        {poll.question}
      </AppText>

      {acceptingVotes ? (
        <AppText variant="micro" color={colors.muted} style={styles.prompt}>
          {pollPrompt(poll)}
        </AppText>
      ) : null}

      <View style={styles.options}>
        {rows.map((row) => {
          const checked = row.checked;
          return (
            <Pressable
              key={row.id}
              onPress={() => press(row.id)}
              disabled={!acceptingVotes || submitting}
              accessibilityRole={poll.multiple ? "checkbox" : "radio"}
              accessibilityState={{ checked, disabled: !acceptingVotes || submitting }}
              accessibilityLabel={t("poll.voteA11y", {
                option: row.text,
                count: tally.known
                  ? t(row.count === 1 ? "poll.voteOne" : "poll.voteOther", {
                      count: row.count,
                    })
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
                checked ? styles.optionSelected : null,
                pressed && acceptingVotes ? { opacity: 0.72 } : null,
              ]}
            >
              <View
                style={[
                  styles.check,
                  shape === "square" ? styles.checkSquare : styles.checkRound,
                  acceptingVotes ? styles.checkActive : styles.checkReadOnly,
                  checked ? styles.checkOn : null,
                ]}
              >
                {checked ? (
                  <Icon name="check" size={13} color={colors.accentInk} />
                ) : null}
              </View>
              <AppText
                variant="body"
                color={colors.ink}
                style={[styles.optionText, checked ? styles.optionTextChecked : null]}
                numberOfLines={3}
              >
                {row.text}
              </AppText>
              <View style={styles.trailing}>
                {row.avatars.length > 0 ? (
                  <View
                    style={styles.avatarStack}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                  >
                    {row.avatars.map((avatar, index) => (
                      <View
                        key={avatar.id}
                        style={[
                          styles.avatarItem,
                          index > 0 ? styles.avatarOverlap : null,
                          { borderColor: bubbleColor },
                        ]}
                      >
                        <SenderAvatar
                          chatId={chatId ?? ""}
                          senderId={avatar.id}
                          title={avatar.label}
                          size={20}
                          enabled={chatId !== undefined}
                          enlarge={false}
                        />
                      </View>
                    ))}
                  </View>
                ) : null}
                <AppText
                  variant="meta"
                  color={row.count > 0 && tally.known ? colors.ink : colors.muted}
                  style={styles.count}
                >
                  {row.countLabel}
                </AppText>
              </View>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.footer}>
        {canViewVotes ? (
          <TextButton
            color={colors.accent}
            style={styles.votesLink}
            onPress={() => setVotesOpen(true)}
            accessibilityLabel={t("poll.viewVotes")}
          >
            {pollVotesLinkLabel(tally)}
          </TextButton>
        ) : (
          <AppText variant="meta" color={colors.muted} style={styles.votesStatic}>
            {pollVotesLabel(tally)}
          </AppText>
        )}
        <IconButton
          icon="share"
          label={t("poll.share")}
          size={16}
          color={colors.muted}
          onPress={() => void sharePoll()}
          style={styles.shareButton}
        />
        <View style={styles.footerMeta}>
          {expiry ? (
            <AppText variant="micro" color={colors.muted}>
              {expiry}
            </AppText>
          ) : null}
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
      </View>

      {shareError ? (
        <AppText
          variant="micro"
          color={colors.danger}
          accessibilityLiveRegion="polite"
        >
          {shareError}
        </AppText>
      ) : null}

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
                const label = pollVoterLabel(voter, unknownVoter, directory);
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

const styles = StyleSheet.create({
  // The bubble pins the width; the card always takes all of it.
  poll: { gap: 6, paddingTop: 1, alignSelf: "stretch" },
  question: { fontFamily: fonts.uiBold, fontSize: 17, lineHeight: 22 },
  prompt: { marginTop: -2 },
  options: { gap: 4, marginTop: 2 },
  // Rows are compact cards on the bubble: selected keeps a neutral highlight
  // so the accent tick and the square/round shape carry the selection.
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: radius.control,
  },
  optionSelected: { backgroundColor: colors.rule },
  optionText: {
    flex: 1,
    minWidth: 0,
    fontFamily: fonts.uiSemibold,
    fontSize: 16,
    lineHeight: 21,
  },
  optionTextChecked: { fontFamily: fonts.uiBold },
  trailing: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  avatarStack: { flexDirection: "row", alignItems: "center" },
  avatarItem: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  avatarOverlap: { marginLeft: -7 },
  count: {
    minWidth: 15,
    textAlign: "right",
    fontFamily: fonts.uiBold,
    fontVariant: ["tabular-nums"],
  },
  check: {
    width: 20,
    height: 20,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  checkSquare: { borderRadius: radius.compact },
  checkRound: { borderRadius: 10 },
  // Open: the accent ring is the invitation, and the fill is the tick.
  checkActive: { borderColor: colors.accent },
  checkOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  // Results only: unchecked stays hollow and muted, never an accent ring.
  checkReadOnly: { borderColor: colors.ruleStrong },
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
  votesLink: { marginVertical: -6 },
  votesStatic: { flexShrink: 1 },
  shareButton: {
    width: 30,
    height: 30,
    marginVertical: -8,
  },
  footerMeta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 8,
    flexWrap: "wrap",
  },
  action: { alignSelf: "flex-start" },
});
