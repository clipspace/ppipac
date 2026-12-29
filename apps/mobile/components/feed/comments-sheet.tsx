/**
 * Comments of one Instagram post or reel.
 *
 * Reading is paged on request, for the comments and for the replies below each
 * of them. Writing is deliberately strict: a comment is published only by
 * pressing the Post button, never by the keyboard, by losing focus or by
 * closing the panel. A second press while one is being sent does nothing, a
 * failed one is not retried, and its text stays where it was. Drafts belong to
 * their post, so switching posts or closing the panel does not lose them.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type TextInputInstance,
} from "react-native";
import { Image } from "expo-image";

import { InitialsAvatar } from "@/components/initials-avatar";
import { AppText } from "@/components/ui/app-text";
import { IconButton, TextButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Sheet } from "@/components/ui/sheet";
import { api } from "@/lib/api";
import {
  instagramRelativeTime,
  knownCountLabel,
} from "@/lib/experimental-instagram";
import { tapLight, warn } from "@/lib/haptics";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/lib/i18n/locales";
import {
  appendComments,
  applyCommentPage,
  commentHasBody,
  commentPostErrorKey,
  commentReplyParentId,
  commentsLoadErrorKey,
  commentSubmitText,
  commentVisual,
  draftForReplyTarget,
  EMPTY_COMMENT_THREAD,
  INSTAGRAM_COMMENT_COUNTER_FROM,
  INSTAGRAM_COMMENT_MAX_LENGTH,
  isConfirmedComment,
  type CommentThread,
  withPostedComments,
} from "@/lib/instagram-comments";
import { colors, fonts, layout, radius, space } from "@/lib/theme";
import type { InstagramComment } from "@/lib/types";

export interface CommentsTarget {
  /** Identity of the post in the feed, handed back with count changes. */
  key: string;
  accountId: string;
  mediaId: string;
  /** Count known before the panel loads, if any. */
  count?: number;
}

interface Composer {
  draft: string;
  replyTo: { parentId: string; username: string } | null;
  sending: boolean;
  error: TranslationKey | null;
}

const EMPTY_COMPOSER: Composer = {
  draft: "",
  replyTo: null,
  sending: false,
  error: null,
};

const composerKey = (target: CommentsTarget) =>
  `${target.accountId}|${target.key}`;

export function CommentsSheet({
  target,
  onClose,
  onClosed,
  onCountChange,
}: {
  /** The post whose comments are open, or null while the panel is closed. */
  target: CommentsTarget | null;
  onClose: () => void;
  onClosed?: () => void;
  onCountChange: (key: string, count: number) => void;
}) {
  const { t } = useI18n();
  const inputRef = useRef<TextInputInstance | null>(null);
  // Keep showing the last post while the panel slides away.
  const [shown, setShown] = useState<CommentsTarget | null>(target);
  const openKey = target ? composerKey(target) : null;
  const openKeyRef = useRef(openKey);
  openKeyRef.current = openKey;

  const [thread, setThread] = useState<CommentThread>(EMPTY_COMMENT_THREAD);
  const [replies, setReplies] = useState<Record<string, CommentThread>>({});
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [count, setCount] = useState<number | null>(null);
  /** Last known count per post, also for one whose panel is closed by now. */
  const countsRef = useRef(new Map<string, number>());
  /** Written since the panel opened: top level under "", replies by parent. */
  const postedRef = useRef(new Map<string, InstagramComment[]>());
  const [composers, setComposers] = useState<Record<string, Composer>>({});
  /** Synchronous guard: state is too late for a double press. */
  const sendingRef = useRef(new Set<string>());
  /** Bumped per opened post; an older answer no longer matches and is dropped. */
  const generationRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const loadingRef = useRef(new Set<string>());
  const onCountChangeRef = useRef(onCountChange);
  onCountChangeRef.current = onCountChange;

  const updateCount = useCallback((post: CommentsTarget, next: number) => {
    const key = composerKey(post);
    countsRef.current.set(key, next);
    if (openKeyRef.current === key) setCount(next);
    onCountChangeRef.current(post.key, next);
  }, []);

  const loadComments = useCallback(
    async (post: CommentsTarget, cursor: string | null) => {
      const generation = generationRef.current;
      if (loadingRef.current.has("")) return;
      loadingRef.current.add("");
      setThread((current) => ({ ...current, loading: true, error: null }));
      try {
        const page = await api.instagramComments(
          post.accountId,
          post.mediaId,
          cursor,
          abortRef.current?.signal,
        );
        if (generationRef.current !== generation) return;
        setThread((current) => {
          const next = applyCommentPage(current, page, cursor);
          const posted = postedRef.current.get("") ?? [];
          return { ...next, items: withPostedComments(next.items, posted, "start") };
        });
        if (page.comment_count !== null) {
          updateCount(post, page.comment_count);
        }
      } catch (error) {
        if (generationRef.current !== generation) return;
        setThread((current) => ({
          ...current,
          loading: false,
          error: commentsLoadErrorKey(error),
        }));
      } finally {
        if (generationRef.current === generation) loadingRef.current.delete("");
      }
    },
    [updateCount],
  );

  const loadReplies = useCallback(
    async (post: CommentsTarget, commentId: string, cursor: string | null) => {
      const generation = generationRef.current;
      if (loadingRef.current.has(commentId)) return;
      loadingRef.current.add(commentId);
      const patch = (change: (current: CommentThread) => CommentThread) =>
        setReplies((all) => ({
          ...all,
          [commentId]: change(all[commentId] ?? EMPTY_COMMENT_THREAD),
        }));
      patch((current) => ({ ...current, loading: true, error: null }));
      try {
        const page = await api.instagramCommentReplies(
          post.accountId,
          post.mediaId,
          commentId,
          cursor,
          abortRef.current?.signal,
        );
        if (generationRef.current !== generation) return;
        patch((current) => {
          const next = applyCommentPage(current, page, cursor);
          const posted = postedRef.current.get(commentId) ?? [];
          return { ...next, items: withPostedComments(next.items, posted, "end") };
        });
      } catch (error) {
        if (generationRef.current !== generation) return;
        patch((current) => ({
          ...current,
          loading: false,
          error: commentsLoadErrorKey(error),
        }));
      } finally {
        if (generationRef.current === generation) {
          loadingRef.current.delete(commentId);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    abortRef.current = controller;
    loadingRef.current = new Set();
    setShown(target);
    setThread(EMPTY_COMMENT_THREAD);
    setReplies({});
    setExpanded(new Set());
    postedRef.current = new Map();
    if (target.count === undefined) countsRef.current.delete(openKey ?? "");
    else countsRef.current.set(openKey ?? "", target.count);
    setCount(target.count ?? null);
    void loadComments(target, null);
    return () => {
      generationRef.current += 1;
      controller.abort();
    };
    // Reload per opened post only; its count changes while the panel is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey]);

  const shownKey = shown ? composerKey(shown) : "";
  const composer = composers[shownKey] ?? EMPTY_COMPOSER;
  const patchComposer = useCallback(
    (key: string, change: (current: Composer) => Composer) =>
      setComposers((all) => ({
        ...all,
        [key]: change(all[key] ?? EMPTY_COMPOSER),
      })),
    [],
  );

  const setReplyTarget = useCallback(
    (comment: InstagramComment | null) => {
      if (sendingRef.current.has(shownKey)) return;
      tapLight();
      patchComposer(shownKey, (current) => {
        const username = comment?.author.username ?? null;
        return {
          ...current,
          error: null,
          draft: draftForReplyTarget(
            current.draft,
            current.replyTo?.username ?? null,
            username,
          ),
          replyTo:
            comment && username
              ? { parentId: commentReplyParentId(comment), username }
              : null,
        };
      });
      if (comment) inputRef.current?.focus();
    },
    [patchComposer, shownKey],
  );

  const text = commentSubmitText(composer.draft);
  const canSend =
    text !== null &&
    !composer.sending &&
    commentHasBody(composer.draft, composer.replyTo?.username ?? null);

  /** Show what Instagram has now, where the comment would have landed. */
  const reloadAround = useCallback(
    (post: CommentsTarget, parentId: string | null) => {
      void loadComments(post, null);
      if (!parentId) return;
      setExpanded((current) => new Set(current).add(parentId));
      void loadReplies(post, parentId, null);
    },
    [loadComments, loadReplies],
  );

  const handleSend = useCallback(async () => {
    if (!shown || !canSend || text === null) return;
    const post = shown;
    const key = shownKey;
    if (sendingRef.current.has(key)) return;
    sendingRef.current.add(key);
    const parentId = composer.replyTo?.parentId ?? null;
    tapLight();
    patchComposer(key, (current) => ({ ...current, sending: true, error: null }));
    try {
      const comment = await api.instagramPostComment(
        post.accountId,
        post.mediaId,
        text,
        parentId,
      );
      patchComposer(key, () => EMPTY_COMPOSER);
      const known = countsRef.current.get(key);
      if (known !== undefined) updateCount(post, known + 1);
      // The panel may be closed or show another post by now.
      if (openKeyRef.current !== key) return;
      if (comment) {
        const place = parentId ?? "";
        postedRef.current.set(place, [
          ...(postedRef.current.get(place) ?? []),
          comment,
        ]);
      }
      if (!comment) {
        reloadAround(post, parentId);
      } else if (parentId) {
        setReplies((all) => {
          const current = all[parentId] ?? EMPTY_COMMENT_THREAD;
          return {
            ...all,
            [parentId]: {
              ...current,
              items: appendComments(current.items, [comment]),
            },
          };
        });
        setThread((current) => ({
          ...current,
          items: current.items.map((item) =>
            item.id === parentId
              ? { ...item, reply_count: item.reply_count + 1 }
              : item,
          ),
        }));
        setExpanded((current) => new Set(current).add(parentId));
      } else {
        setThread((current) => ({
          ...current,
          items: appendComments([comment], current.items),
        }));
      }
    } catch (error) {
      warn();
      const errorKey = commentPostErrorKey(error);
      patchComposer(key, (current) => ({
        ...current,
        sending: false,
        error: errorKey,
      }));
      // Let the person see for themselves whether it went through.
      if (
        errorKey === "experimental.comments.postUncertain" &&
        openKeyRef.current === key
      ) {
        reloadAround(post, parentId);
      }
    } finally {
      sendingRef.current.delete(key);
    }
  }, [
    canSend,
    composer.replyTo,
    patchComposer,
    reloadAround,
    shown,
    shownKey,
    text,
    updateCount,
  ]);

  const toggleReplies = useCallback(
    (comment: InstagramComment) => {
      tapLight();
      const open = expanded.has(comment.id);
      setExpanded((current) => {
        const next = new Set(current);
        if (open) next.delete(comment.id);
        else next.add(comment.id);
        return next;
      });
      if (!open && shown && !replies[comment.id]?.loaded) {
        void loadReplies(shown, comment.id, null);
      }
    },
    [expanded, loadReplies, replies, shown],
  );

  const countLabel = knownCountLabel(count);
  const title =
    countLabel !== null
      ? t("experimental.comments.openCount", { count: countLabel })
      : t("experimental.comments.title");
  const unavailable =
    thread.error === "experimental.comments.unavailable" && !thread.loaded;
  const remaining = INSTAGRAM_COMMENT_MAX_LENGTH - composer.draft.length;

  const renderComment = (comment: InstagramComment, isReply: boolean) => {
    const likes = comment.like_count ? knownCountLabel(comment.like_count) : null;
    const meta = [
      instagramRelativeTime(
        comment.created_at === null ? null : String(comment.created_at),
      ),
      likes !== null ? t("experimental.comments.likes", { count: likes }) : "",
    ].filter((part) => part !== "");
    const name = comment.author.username || comment.author.full_name || "?";
    const visual = commentVisual(comment);
    return (
      <View style={styles.comment}>
        <InitialsAvatar
          title={comment.author.full_name || name}
          colorKey={name}
          size={isReply ? 26 : 34}
          uri={comment.author.avatar_url}
          priority="low"
          retry
        />
        <View style={styles.commentCopy}>
          <View accessible={visual.gifUrl === null} style={styles.commentText}>
            <AppText variant="label" numberOfLines={1}>
              {name}
            </AppText>
            {visual.text !== null ? (
              <AppText variant="body" selectable>
                {visual.text}
              </AppText>
            ) : null}
            {visual.gifUrl !== null ? (
              <CommentGif
                uri={visual.gifUrl}
                size={isReply ? 140 : 200}
                label={`${name}: GIF`}
                retryLabel={t("experimental.retry")}
              />
            ) : null}
            {meta.length > 0 ? (
              <AppText variant="micro" color={colors.muted}>
                {meta.join(" · ")}
              </AppText>
            ) : null}
          </View>
          {comment.author.username && isConfirmedComment(comment) ? (
            <LinkButton
              label={t("experimental.comments.reply")}
              accessibilityLabel={`${t("experimental.comments.reply")} @${comment.author.username}`}
              disabled={composer.sending}
              onPress={() => setReplyTarget(comment)}
            />
          ) : null}
        </View>
      </View>
    );
  };

  const renderReplies = (comment: InstagramComment) => {
    const state = replies[comment.id] ?? EMPTY_COMMENT_THREAD;
    const replyCount = Math.max(comment.reply_count, state.items.length);
    if (replyCount === 0 && !state.loading && !state.error) return null;
    const open = expanded.has(comment.id);
    const showMore = !state.loaded || state.cursor !== null;
    return (
      <View style={styles.replies}>
        {open
          ? state.items.map((reply) => (
              <View key={reply.id}>{renderComment(reply, true)}</View>
            ))
          : null}
        {open && state.loading ? (
          <ActivityIndicator
            size="small"
            color={colors.muted}
            style={styles.repliesSpinner}
          />
        ) : null}
        {open && state.error ? (
          <AppText variant="meta" color={colors.danger}>
            {t(state.error)}
          </AppText>
        ) : null}
        <View style={styles.replyActions}>
          {open && showMore && !state.loading ? (
            <LinkButton
              label={
                state.error
                  ? t("experimental.retry")
                  : t("experimental.comments.moreReplies")
              }
              onPress={() => {
                if (!shown) return;
                void loadReplies(
                  shown,
                  comment.id,
                  state.loaded ? state.cursor : null,
                );
              }}
            />
          ) : null}
          <LinkButton
            label={
              open
                ? t("experimental.comments.hideReplies")
                : t("experimental.comments.viewReplies", {
                    count: String(replyCount),
                  })
            }
            expanded={open}
            onPress={() => toggleReplies(comment)}
          />
        </View>
      </View>
    );
  };

  return (
    <Sheet
      visible={target !== null}
      onClose={onClose}
      onClosed={onClosed}
      dragFromHandleOnly
      header={
        <View style={styles.header}>
          <AppText
            variant="section"
            style={styles.title}
            accessibilityRole="header"
          >
            {title}
          </AppText>
          <IconButton
            icon="close"
            label={t("common.close")}
            onPress={onClose}
          />
        </View>
      }
      footer={
        unavailable ? undefined : (
          <View style={styles.composer}>
            {composer.error ? (
              <View accessibilityLiveRegion="polite">
                <AppText variant="meta" color={colors.danger}>
                  {t(composer.error)}
                </AppText>
              </View>
            ) : null}
            {composer.replyTo ? (
              <View style={styles.replyBanner}>
                <AppText
                  variant="meta"
                  color={colors.muted}
                  numberOfLines={1}
                  style={styles.replyBannerText}
                >
                  {t("experimental.comments.replyingTo", {
                    username: composer.replyTo.username,
                  })}
                </AppText>
                <IconButton
                  icon="close"
                  size={16}
                  label={t("experimental.comments.cancelReply")}
                  disabled={composer.sending}
                  onPress={() => setReplyTarget(null)}
                />
              </View>
            ) : null}
            <View style={styles.inputRow}>
              {/* No onSubmitEditing: only the button may publish. */}
              <TextInput
                ref={inputRef}
                value={composer.draft}
                onChangeText={(draft) =>
                  patchComposer(shownKey, (current) => ({ ...current, draft }))
                }
                editable={!composer.sending}
                multiline
                maxLength={INSTAGRAM_COMMENT_MAX_LENGTH}
                placeholder={t("experimental.comments.placeholder")}
                placeholderTextColor={colors.muted}
                accessibilityLabel={t("experimental.comments.placeholder")}
                style={styles.input}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(
                  composer.sending
                    ? "experimental.comments.posting"
                    : "experimental.comments.post",
                )}
                accessibilityState={{
                  disabled: !canSend,
                  busy: composer.sending,
                }}
                disabled={!canSend}
                onPress={() => void handleSend()}
                style={({ pressed }) => [
                  styles.send,
                  canSend || composer.sending ? null : styles.sendDisabled,
                  pressed ? styles.pressed : null,
                ]}
              >
                {composer.sending ? (
                  <ActivityIndicator size="small" color={colors.paper} />
                ) : (
                  <Icon name="arrowUp" size={20} color={colors.paper} />
                )}
              </Pressable>
            </View>
            {remaining <= INSTAGRAM_COMMENT_COUNTER_FROM ? (
              <AppText
                variant="micro"
                color={colors.muted}
                style={styles.counter}
              >
                {remaining}
              </AppText>
            ) : null}
          </View>
        )
      }
    >
      <View style={styles.body}>
        {thread.error ? (
          <Notice
            tone={unavailable ? "offline" : "danger"}
            action={
              unavailable ? undefined : (
                <TextButton
                  onPress={() => {
                    if (!shown) return;
                    void loadComments(
                      shown,
                      thread.loaded ? thread.cursor : null,
                    );
                  }}
                >
                  {t("experimental.retry")}
                </TextButton>
              )
            }
          >
            {t(thread.error)}
          </Notice>
        ) : null}

        {thread.items.map((comment) => (
          <View key={comment.id}>
            {renderComment(comment, false)}
            {renderReplies(comment)}
          </View>
        ))}

        {thread.loading ? (
          <View style={styles.state} accessibilityLiveRegion="polite">
            <ActivityIndicator size="small" color={colors.muted} />
            <AppText variant="meta" color={colors.muted}>
              {t("experimental.comments.loading")}
            </AppText>
          </View>
        ) : thread.loaded && thread.items.length === 0 && !thread.error ? (
          <View style={styles.state}>
            <AppText variant="label">{t("experimental.comments.empty")}</AppText>
            <AppText variant="meta" color={colors.muted}>
              {t("experimental.comments.emptyBody")}
            </AppText>
          </View>
        ) : thread.cursor !== null && !thread.error ? (
          <TextButton
            style={styles.loadMore}
            onPress={() => {
              if (shown) void loadComments(shown, thread.cursor);
            }}
          >
            {t("experimental.comments.loadMore")}
          </TextButton>
        ) : null}
      </View>
    </Sheet>
  );
}

/**
 * Bounded GIF preview for a media comment. Loading shows a spinner over an
 * empty frame; a failed (or expired signed URL) load becomes a retry button.
 */
function CommentGif({
  uri,
  size,
  label,
  retryLabel,
}: {
  uri: string;
  size: number;
  label: string;
  retryLabel: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setAttempt(0);
    setLoaded(false);
    setFailed(false);
  }, [uri]);
  const retry = () => {
    setLoaded(false);
    setFailed(false);
    setAttempt((current) => current + 1);
  };
  return (
    <View style={[styles.gifFrame, { width: size, height: size }]}>
      {failed ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${retryLabel} ${label}`}
          onPress={retry}
          style={styles.gifPlaceholder}
        >
          <Icon name="image" size={24} color={colors.muted} />
          <Icon name="retry" size={16} color={colors.muted} />
        </Pressable>
      ) : (
        <>
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={label}
            style={StyleSheet.absoluteFill}
          >
            <Image
              key={`${uri}#${attempt}`}
              source={{ uri }}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              transition={120}
              cachePolicy="memory-disk"
              onLoad={() => setLoaded(true)}
              onError={() => setFailed(true)}
              accessibilityIgnoresInvertColors
              accessible={false}
            />
          </View>
          {!loaded ? (
            <View style={styles.gifPlaceholder} pointerEvents="none">
              <ActivityIndicator size="small" color={colors.muted} />
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

/** Small text action below a comment with a full-size touch target. */
function LinkButton({
  label,
  accessibilityLabel,
  disabled = false,
  expanded,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  expanded?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled, expanded }}
      disabled={disabled}
      hitSlop={{ top: 4, bottom: 4, left: 8, right: 8 }}
      onPress={onPress}
      style={({ pressed }) => [styles.link, pressed ? styles.pressed : null]}
    >
      <AppText variant="meta" color={colors.muted} style={styles.linkText}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: space.sm },
  title: { flex: 1, minWidth: 0 },
  body: { minHeight: 240, gap: space.md },
  state: {
    minHeight: 120,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  loadMore: { alignSelf: "center" },
  comment: { flexDirection: "row", gap: space.sm },
  commentCopy: { flex: 1, minWidth: 0 },
  commentText: { gap: 2 },
  gifFrame: {
    marginTop: space.xs,
    alignSelf: "flex-start",
    borderRadius: radius.control,
    overflow: "hidden",
    backgroundColor: colors.raised,
  },
  gifPlaceholder: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
  },
  replies: { marginLeft: 42, gap: space.sm },
  repliesSpinner: { alignSelf: "flex-start" },
  replyActions: { flexDirection: "row", flexWrap: "wrap", columnGap: space.lg },
  link: { alignSelf: "flex-start", minHeight: 40, justifyContent: "center" },
  linkText: { fontFamily: fonts.uiMedium },
  pressed: { opacity: 0.6 },
  composer: { gap: space.sm },
  replyBanner: { flexDirection: "row", alignItems: "center" },
  replyBannerText: { flex: 1, minWidth: 0 },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: space.sm },
  input: {
    flex: 1,
    minHeight: layout.touch,
    maxHeight: 120,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: colors.rule,
    borderRadius: radius.control,
    backgroundColor: colors.raised,
    color: colors.ink,
    fontFamily: fonts.ui,
    fontSize: 15,
    textAlignVertical: "center",
  },
  send: {
    width: layout.touch,
    height: layout.touch,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    backgroundColor: colors.ink,
  },
  sendDisabled: { opacity: 0.35 },
  counter: { textAlign: "right" },
});
