import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type TextInputInstance,
} from "react-native";
import { FlashList } from "@shopify/flash-list";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import type { ChatParticipant, MediaKind, MediaRef } from "@ppipac/contracts";

import {
  canCreatePoll,
  pollCreationReadOnly,
  supports,
} from "@/lib/beta";
import type { Capabilities, ChatSource, UploadAsset } from "@/lib/types";
import {
  imageSource,
  kindForMime,
  pickAudio,
  pickDocument,
  requiresJpegImageUpload,
  uploadAsset,
} from "@/lib/media";
import { openCameraCapture } from "@/lib/camera-route";
import { openGalleryPicker } from "@/lib/media-picker-route";
import { composerAction } from "@/lib/composer-action";
import { replyReducer } from "@/lib/composer-reply";
import {
  summarizeDraftHandoff,
  type DraftHandoffResult,
} from "@/lib/composer-submit";
import {
  buildMentionIndex,
  composerOwner,
  draftSeed,
  insertMentionText,
  isStaleDraftEcho,
  mentionAllMatches,
  mentionRows,
  queryMentionParticipants,
  sendText,
  STALE_DRAFT_ECHO_MS,
  type MentionIndexEntry,
  type SentEchoGuard,
} from "@/lib/composer-draft";
import type { OptimisticMediaHint } from "@/lib/optimistic-message";
import { createClientId } from "@/lib/message-cache";
import {
  cachedDeviceContacts,
  loadDeviceContacts,
  type DeviceContact,
} from "@/lib/device-contacts";
import {
  acceptImagePasteEvent,
  clipboardPasteEventResult,
  subscribeClipboardImagePaste,
  type ClipboardPasteEvent,
  type ImagePasteStamp,
} from "@/lib/clipboard-image";
import {
  colorForKey,
  formatBytes,
  formatDuration,
  initials,
  messageSnippet,
} from "@/lib/format";
import { tapLight, warn } from "@/lib/haptics";
import { useI18n } from "@/lib/i18n";
import { motion } from "@/lib/motion";
import {
  privateReplyBannerSnippet,
  privateReplyBannerTitle,
  privateReplyFallbackBodyText,
  privateReplySendFields,
  privateReplySnapshotForTarget,
} from "@/lib/private-reply";
import { offlineCopy, isNetworkFailure, isOfflineNotice } from "@/lib/offline";
import {
  RECORDING_BARS,
  RECORDING_MAX_MS,
  RECORDING_MIN_MS,
  RECORDING_SAMPLE_INTERVAL_MS,
  appendMeterSample,
  createRecordingClock,
  dbfsToLevel,
  elapsedRecordingMs,
  isRecordingLongEnough,
  latestMeterBars,
  pauseRecordingClock,
  recordingCountdown,
  resumeRecordingClock,
  serializeRecordingWaveform,
  shouldAutoStopRecording,
  shouldWarnRecordingLimit,
  smoothMeterLevel,
  type RecordingClock,
} from "@/lib/recording";
import { initialUploadQueue, stagedGlyph } from "@/lib/share-intent";
import {
  isPreviewable,
  ringFraction,
  uploadReducer,
  UPLOAD_START,
  type UploadEvent,
  type UploadState,
} from "@/lib/upload-preview";
import {
  MAX_PHOTO_ATTACHMENTS,
  planPhotoBatch,
  photoBatchRoom,
  SerialTaskQueue,
} from "@/lib/upload-batch";
import { appearanceMode, chromeTokens, colors, fonts, radius, scheme, variant } from "@/lib/theme";
import { modeChromeOverrides } from "@/lib/variant-style";
import { AppText } from "./ui/app-text";
import { Checkbox } from "./ui/checkbox";
import { Icon, type IconName } from "./ui/icons";
import { IconButton, TextButton } from "./ui/button";
import { Notice } from "./ui/notice";
import { PressableScale } from "./ui/pressable-scale";
import { ProgressBar } from "./ui/progress-bar";
import { Sheet } from "./ui/sheet";
import { UploadPreview } from "./ui/upload-preview";
import {
  isSendableStaged,
  textAfterSend,
  toStagedDraft,
  uploadSummary,
  withoutQueued,
  withoutSent,
  type DraftSending,
} from "@/lib/staged-draft";
import { stagedDrafts } from "@/lib/staged-draft-store";
import { useAuth } from "@/lib/auth";
import { getDraft, readDraft } from "@/lib/local-prefs";
import { outboxClientIds } from "@/lib/outbox-runtime";
import {
  forgetUpload,
  handOffUpload,
  rememberedUpload,
  rememberUpload,
} from "@/lib/upload-handoff";
import { ScheduleSheet } from "./schedule-sheet";
import { MediaPicker } from "./media-picker";
import type { BetaMessage, BetaMessageCreate } from "@/lib/types";
import { useKeyboardCoveredInset } from "@/lib/use-keyboard";
import { useOffline } from "@/lib/use-offline";
import { usePreferences } from "@/lib/use-preferences";

/**
 * WhatsApp chrome over the measured tokens. Every other mode resolves to the
 * tokens it always used, so this is a no-op there.
 */
const modeChrome = modeChromeOverrides(appearanceMode.id, scheme);
const composerSurface = modeChrome.composerSurface ?? chromeTokens.composerColor;
const composerPlaceholder = modeChrome.composerPlaceholder ?? colors.muted;
const sendColor = modeChrome.sendColor ?? chromeTokens.sendColor;
const sendInk = modeChrome.sendInk ?? chromeTokens.sendInk;

/** High-quality m4a plus metering so the live waveform can follow the mic. */
const RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
};

/** Local media handed to the chat screen when a staging stayed offline. */
export interface ComposerLocalMedia {
  asset: UploadAsset;
  kind: MediaKind;
  voiceNote?: boolean;
  viewOnce?: boolean;
  width?: number;
  height?: number;
  durationMs?: number;
}

interface ComposerProps {
  replyTo: BetaMessage | null;
  editing: BetaMessage | null;
  chatTitle: string;
  capabilities: Capabilities;
  /** Chat source, used to scope image conversion to JPEG-requiring targets. */
  chatSource?: ChatSource;
  /** Group members; empty for direct chats and sources without mentions. */
  participants?: ChatParticipant[];
  /** Offer the "tag everyone" row; only sources that expand `@all` (WhatsApp groups). */
  mentionAllAllowed?: boolean;
  viewOnceAllowed: boolean;
  /** True for the instance-local ppipac room. */
  serverLocal?: boolean;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onSend: (
    body: BetaMessageCreate,
    media?: OptimisticMediaHint,
    localMedia?: ComposerLocalMedia,
    /** Part of a send that has to go through the outbox as a whole. */
    queue?: boolean,
  ) => void | Promise<unknown>;
  /** Queue the same message for later; absent when scheduling is unavailable. */
  onSchedule?: (body: BetaMessageCreate, at: Date) => void | Promise<unknown>;
  onEditSubmit: (text: string) => void;
  /** `false` stops the indicator immediately (send, blur); omitted means typing. */
  onTyping: (typing?: boolean) => void;
  onCreatePoll: () => void;
  /**
   * Chat-level poll creation gate (local polls or account-backed native
   * polls). Omitted falls back to the capability check alone.
   */
  pollCreationAllowed?: boolean;
  /** Device-local draft restored when the chat opens. */
  initialText?: string;
  /** Identity of that draft's owner (the chat); a change reseeds the field. */
  draftKey?: string;
  onTextChange?: (text: string) => void;
  /** Files handed over by the share sheet (or a parent), uploaded on mount. */
  initialAssets?: UploadAsset[];
}

/** Rows of the virtualized `@` popup, in display order (`@all` last). */
type MentionListRow =
  | { kind: "all"; key: "mention-all"; active: boolean }
  | {
      kind: "participant";
      key: string;
      active: boolean;
      suggestion: MentionIndexEntry<ChatParticipant>;
    };

/**
 * Fixed row metrics so the popup can give FlashList a bounded height (it
 * needs one to virtualize) equal to its content until the 320 px ceiling.
 * A row's minHeight is 58; the 2 px separator sits between rows and the list
 * has 4 px padding on both ends.
 */
const MENTION_ROW_HEIGHT = 58;
const MENTION_ROW_GAP = 2;
const MENTION_LIST_PADDING = 4;
const MENTION_LIST_MAX_HEIGHT = 320;

function mentionListHeight(rowCount: number): number {
  if (rowCount <= 0) return 0;
  const rows = rowCount * MENTION_ROW_HEIGHT;
  const gaps = Math.max(0, rowCount - 1) * MENTION_ROW_GAP;
  return Math.min(
    MENTION_LIST_MAX_HEIGHT,
    rows + gaps + MENTION_LIST_PADDING * 2,
  );
}

function mentionRowKey(row: MentionListRow): string {
  return row.key;
}

function mentionRowType(row: MentionListRow): string {
  return row.kind;
}

/** Stable default so a chat without members never rebuilds the mention index. */
const NO_PARTICIPANTS: ChatParticipant[] = [];
const NO_STAGED: Staged[] = [];

interface Staged {
  /** Stable local key: a media id only exists once the upload has landed. */
  key: string;
  /** The uploaded media; null while the upload is still running or offline. */
  media: MediaRef | null;
  /** The local file, kept from picking so Send never has to wait for it. */
  file?: UploadAsset;
  name: string;
  /** Local asset URI so the preview appears before the upload finishes. */
  previewUri?: string;
  /** From the asset's MIME while uploading, from the media ref afterwards. */
  kind: MediaKind;
  /** Recorded in the voice bar, so the upload is sent as a WhatsApp voice note. */
  voiceNote?: boolean;
  /** The message that carries it, fixed by the first press of Send. */
  clientId?: string;
  /** The picker's byte count, shown while `media` is absent. */
  size?: number;
  upload: UploadState;
}

/** The same ceiling WhatsApp uses for one photo message. */
const MAX_PHOTOS = MAX_PHOTO_ATTACHMENTS;

/** Air under the input row while the IME covers the screen (it is not a gap). */
const KEYBOARD_TAIL = 8;

/**
 * Opt-in capability flag for ImagePasteEditText on Android. RN forwards this
 * existing Fabric prop as dragAndDropFilter; our manager reads it to advertise
 * image/* to the IME (Gboard clipboard image tap) and to intercept image paste
 * only on this composer, never on other TextInputs.
 */
const IMAGE_PASTE_TYPES: string[] = ["image/*"];

/** The attach sheet's close animation; another modal waits it out. */
const SHEET_CLOSE_MS = 220;

/** The composer's small arrivals: a banner, a tray, the action swap. */
const FADE_IN_FAST = FadeIn.duration(motion.duration.press);
const FADE_OUT_FAST = FadeOut.duration(motion.duration.press);
const LAYOUT_SETTLE = LinearTransition.duration(motion.duration.quick);

/**
 * One square in the attachment sheet: a 48 dp raised tile with a glyph, and a
 * label under it. The sheet is a grid of these, not a wrapped row of text
 * buttons.
 */
function AttachTile({
  icon,
  label,
  onPress,
  disabled = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={() => {
        if (disabled) return;
        tapLight();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.attachTileWrap,
        pressed ? { opacity: 0.7 } : null,
        disabled ? { opacity: 0.4 } : null,
      ]}
    >
      <View style={styles.attachTile}>
        <Icon name={icon} size={22} color={colors.text} />
      </View>
      <AppText variant="micro" numberOfLines={1} style={styles.attachTileLabel}>
        {label}
      </AppText>
    </Pressable>
  );
}

/**
 * Memoised because it is a sibling of the message list: every re-render of the
 * conversation screen (the "Latest" pill appearing, an IME inset, a typing
 * event) used to rebuild this whole subtree on the JS thread. Its own state
 * still re-renders it; only identical props bail out.
 */
export const Composer = memo(function Composer({
  replyTo,
  editing,
  chatTitle,
  capabilities,
  chatSource,
  participants = NO_PARTICIPANTS,
  mentionAllAllowed = false,
  viewOnceAllowed,
  serverLocal = false,
  onCancelReply,
  onCancelEdit,
  onSend,
  onSchedule,
  onEditSubmit,
  onTyping,
  onCreatePoll,
  pollCreationAllowed,
  initialText = "",
  draftKey = "",
  onTextChange,
  initialAssets,
}: ComposerProps) {
  const insets = useSafeAreaInsets();
  /**
   * Non-zero while Android's keyboard is up. The chat screen pads the whole
   * column (list and composer) by this, so the composer must not add it again —
   * it only swaps its own navigation-bar padding for a small tail above the IME.
   */
  const keyboardInset = useKeyboardCoveredInset(insets.bottom);
  /**
   * The bar's bottom air follows the keyboard instead of snapping: the IME
   * slides, so the padding eases to its new value. The measured height of the
   * composer itself is untouched.
   */
  const reduced = useReducedMotion();
  const bottomInset =
    keyboardInset > 0 ? KEYBOARD_TAIL : Math.max(insets.bottom, KEYBOARD_TAIL);
  const bottomPadding = useSharedValue(bottomInset);
  useEffect(() => {
    bottomPadding.value = reduced
      ? bottomInset
      : withTiming(bottomInset, { duration: motion.duration.base });
  }, [bottomInset, bottomPadding, reduced]);
  const rootStyle = useAnimatedStyle(() => ({
    paddingBottom: bottomPadding.value,
  }));
  const { t } = useI18n();
  const { offline } = useOffline();
  const preferences = usePreferences();
  const voiceNotesAllowed = preferences["messaging.send_voice_notes"] !== false;
  const [text, setText] = useState("");
  const [staged, setStaged] = useState<Staged[]>([]);
  const [viewOnce, setViewOnce] = useState(false);
  const [attachMenu, setAttachMenu] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const recordingRef = useRef(false);
  /** Frozen clock value while a take is paused; null means it is running. */
  const [recordingPausedAt, setRecordingPausedAt] = useState<number | null>(null);
  const recordingPaused = recordingPausedAt !== null;
  /** Pause-aware whole take elapsed time, drives the clock and countdown. */
  const [recordingElapsedMs, setRecordingElapsedMs] = useState(0);
  /** Newest ~10 Hz level samples shown as the live waveform. */
  const [meterBars, setMeterBars] = useState<number[]>([]);
  const recordingClockRef = useRef<RecordingClock>(createRecordingClock(0));
  const recordingSamplesRef = useRef<number[]>([]);
  const recordingSmoothRef = useRef(0);
  const recordingWarnedRef = useRef(false);
  const stopRecordingRef = useRef<
    (discard: boolean, auto?: boolean) => Promise<void>
  >(async () => {});
  const [imageInputFocused, setImageInputFocused] = useState(false);
  const [mentions, setMentions] = useState<string[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [deviceContacts, setDeviceContacts] = useState<DeviceContact[]>(() =>
    cachedDeviceContacts(),
  );
  /** Local keys for staged uploads; the server id is not known until they land. */
  const uploadSeq = useRef(0);
  /** Synchronous mirror of `staged`, so rapid paste/upload calls see the cap. */
  const stagedRef = useRef<Staged[]>([]);
  const viewOnceRef = useRef(false);
  /** Files a send in progress already gave to the outbox, which uploads them. */
  const handedOverRef = useRef(new Set<string>());
  /** Current values for work that finishes after the render that started it. */
  const convertImagesToJpeg = requiresJpegImageUpload(chatSource, capabilities);
  const latest = useRef({ offline, editing, replyTo, convertImagesToJpeg });
  latest.current = { offline, editing, replyTo, convertImagesToJpeg };
  /** False once the composer unmounts, so a camera result cannot upload into a dead screen. */
  const mountedRef = useRef(true);
  /** Guards against two rapid camera taps stacking two camera modals. */
  const cameraOpeningRef = useRef(false);
  /** Photo uploads run one batch at a time so progress and slots stay honest. */
  const [uploadQueue] = useState(() => new SerialTaskQueue());
  /** Dedupe stamp for native image-paste events (commitContent + Paste menu). */
  const lastImagePaste = useRef<ImagePasteStamp | null>(null);
  /** Latest native event handler; the listener subscribes once per focus. */
  const imagePasteHandler = useRef<(event: ClipboardPasteEvent) => void>(() => {});
  /** True from submit latch until every body in the send cycle settles. */
  const [sending, setSending] = useState(false);
  const inFlightRef = useRef(false);
  /** The id a text without attachments keeps while it is tried again. */
  const textSendRef = useRef<DraftSending | null>(null);
  /** The send being saved, stored with the draft until the outbox has it. */
  const sendingRef = useRef<DraftSending | null>(null);
  const userId = useAuth().user?.id ?? "";
  /** Imperative handle so a controlled clear also clears the native field. */
  const inputRef = useRef<TextInputInstance | null>(null);
  /**
   * Text just sent and its clear timestamp. Android's controlled TextInput can
   * deliver a late onChangeText with the old value; the guard swallows that
   * echo so the sent text does not jump back into the composer.
   */
  const sentEchoRef = useRef<SentEchoGuard | null>(null);

  // expo-audio records to the platform default container (m4a on Android and
  // iOS). The server accepts audio/mp4 for exactly this path. Metering is on
  // so the recording pill can draw a live waveform from `status.metering`.
  const recorder = useAudioRecorder(RECORDING_OPTIONS);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (editing) {
      setAttachMenu(false);
      setMentions([]);
      setMentionQuery(null);
    }
  }, [editing]);

  /**
   * Seeding the field from the draft — the one place that may overwrite what
   * the user sees.
   *
   * The field is fully controlled, so a reseed is a rollback: the draft store
   * lives one screen up, loads asynchronously and notifies on every change, so
   * an unguarded effect here used to replace `"ahoj "` with the stored
   * `"ahoj"`. `draftSeed` (lib/composer-draft.ts) only lets it through on a
   * new owner (another chat, another edit target) or before the first
   * keystroke; after that the live value wins.
   */
  const owner = composerOwner(draftKey, editing);
  const seededOwner = useRef<string | null>(null);
  const typedSinceSeed = useRef(false);
  /** Latest field text, updated synchronously with every setText. */
  const latestText = useRef(text);
  function updateText(next: string) {
    latestText.current = next;
    setText(next);
  }
  /** Remember what was just sent so a late native echo cannot resurrect it. */
  function guardSentEcho() {
    const sent = latestText.current;
    if (sent.length > 0) {
      sentEchoRef.current = { text: sent, at: Date.now() };
    }
  }
  /** Clear the native input alongside the controlled state. */
  function clearNativeInput() {
    const input = inputRef.current;
    if (!input) return;
    try {
      input.clear();
    } catch {
      // The controlled `value` still keeps the field empty on web/mocks.
    }
  }
  /** Put native text back in step with the live JS value without a state set. */
  function syncNativeInput(next: string) {
    const input = inputRef.current;
    if (!input) return;
    try {
      input.setNativeProps({ text: next });
    } catch {
      if (next === "") {
        try {
          input.clear();
        } catch {
          // The controlled `value` still renders the current state next pass.
        }
      }
    }
  }

  /**
   * This chat was left while a send was being saved: its text is still stored
   * and must not come back into the field. Wait until it is known what is left.
   */
  const [seedWaits, setSeedWaits] = useState(
    () => draftKey !== "" && stagedDrafts.submission(draftKey) !== null,
  );
  useEffect(() => {
    if (!seedWaits) return;
    let cancelled = false;
    const done = () => {
      if (!cancelled) setSeedWaits(false);
    };
    // A turn later, once the cleared text has reached the draft store.
    const settled = () => setTimeout(done, 0);
    void Promise.resolve(stagedDrafts.submission(draftKey)).then(settled, settled);
    return () => {
      cancelled = true;
    };
  }, [draftKey, seedWaits]);

  useEffect(() => {
    if (seedWaits && !editing) return;
    if (!editing && seededOwner.current === null && typedSinceSeed.current) {
      // Something new was written while waiting; it wins over the store.
      seededOwner.current = owner;
      return;
    }
    const seed = draftSeed({
      owner,
      draft: editing ? (editing.text ?? "") : initialText,
      text: latestText.current,
      touched: typedSinceSeed.current,
      seededOwner: seededOwner.current,
    });
    if (seed === null) return;
    seededOwner.current = owner;
    typedSinceSeed.current = false;
    updateText(seed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, editing, initialText, seedWaits]);

  /**
   * Unsent attachments wait out of sight while a message is edited, and are
   * back when the edit ends.
   *
   * What a send can actually carry: uploaded media, and files that are still
   * uploading or waiting, which the outbox finishes. A failed upload stays in
   * the strip (to retry or remove) but is not content.
   */
  const strip = editing ? NO_STAGED : staged;
  const stagedReady = strip.filter(isSendableStaged);
  /** The upload line; null when nothing in the strip is on its way. */
  const upload = uploadSummary(strip);
  const uploading = upload !== null;
  const canSend =
    !recording &&
    (text.trim().length > 0 || stagedReady.length > 0) &&
    !editing?.deleted;
  const sendDisabled = !canSend || sending;
  const recordingCountdownState = recordingCountdown(recordingElapsedMs);
  const recordingTooShort =
    recording && !isRecordingLongEnough(recordingElapsedMs, RECORDING_MIN_MS);
  const recordingSilent =
    meterBars.length === 0 ||
    meterBars.slice(-4).every((level) => level < 0.025);
  const sendAccessibilityLabel = editing
    ? t("composer.saveEdit")
    : text.trim().length === 0 &&
        stagedReady.length === 1 &&
        stagedReady[0]?.voiceNote
      ? t("composer.sendVoiceNote")
      : t("composer.sendMessage");
  const canPhoto = supports(capabilities, "media");
  const canFile = supports(capabilities, "attachments");
  const canVoice = supports(capabilities, "voice") && voiceNotesAllowed;
  /**
   * The one round button beside the pill: a microphone on an empty field, send
   * (or the edit check) otherwise. A running take keeps it as the microphone so
   * a tap stops it; the recording bar carries discard and stop as well.
   */
  const action = composerAction({
    hasContent: text.trim().length > 0 || stagedReady.length > 0,
    canVoice,
    editing: Boolean(editing),
    recording,
  });
  /**
   * The mic and the send arrow share one slot and crossfade: the round button
   * never jumps to a different position when the field gains its first
   * character.
   */
  const sendProgress = useSharedValue(action === "send" ? 1 : 0);
  useEffect(() => {
    const target = action === "send" ? 1 : 0;
    sendProgress.value = reduced
      ? target
      : withTiming(target, { duration: motion.duration.press });
  }, [action, reduced, sendProgress]);
  const micStyle = useAnimatedStyle(() => ({ opacity: 1 - sendProgress.value }));
  const sendStyle = useAnimatedStyle(() => ({ opacity: sendProgress.value }));
  /**
   * A tiny press-release on the send button when a message leaves, so the
   * composer visibly hands the draft off to the bubble entering the list.
   */
  const sendKick = useSharedValue(0);
  const sendKickStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - sendKick.value * 0.14 }],
  }));
  /** An idle breathing dot when no bars have arrived yet or the room is silent. */
  const idlePulse = useSharedValue(1);
  useEffect(() => {
    if (reduced || !recording || recordingPaused) {
      idlePulse.value = 1;
      return;
    }
    idlePulse.value = withRepeat(
      withTiming(0.35, { duration: 550 }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(idlePulse);
    };
  }, [idlePulse, reduced, recording, recordingPaused]);
  const idlePulseStyle = useAnimatedStyle(() => ({
    opacity: idlePulse.value,
  }));
  function kickSendAnimation() {
    if (reduced) return;
    sendKick.value = 0;
    sendKick.value = withSequence(
      withTiming(1, { duration: 90, easing: motion.easing.in }),
      withTiming(0, {
        duration: motion.duration.entrance,
        easing: motion.easing.out,
      }),
    );
  }
  const canPoll =
    (pollCreationAllowed ?? canCreatePoll(capabilities)) && !editing;
  const pollReadOnly = pollCreationReadOnly(capabilities) && !editing;
  const canAttach =
    canPhoto || canFile || canVoice || canPoll || pollReadOnly;
  /** WhatsApp leaves room for a caption beside ten photos; match that ceiling. */
  const photoRoom = Math.max(0, MAX_PHOTOS - staged.length);

  /*
   * A file shared into this chat uploads once, through the same loop the
   * picker uses. The stash is taken here, not during render, so a re-render
   * cannot replay it; the ref guards a double effect in strict mode. While
   * offline nothing is taken: the stash waits for the chat to retry when the
   * connection returns.
   */
  const sharedUploaded = useRef(false);
  useEffect(() => {
    if (sharedUploaded.current) return;
    const queued = initialUploadQueue(initialAssets, draftKey);
    if (queued.length === 0) return;
    sharedUploaded.current = true;
    void uploadPhotos(queued);
    // Mount, and again when connectivity returns.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offline]);

  /*
   * Attachments left unsent in this chat come back when it opens again, also
   * after the app was closed. Files the server does not have yet upload again,
   * or join their upload if it is still running.
   * Nothing is saved before the stored ones are read, so they are never
   * overwritten by an empty strip.
   */
  const stagedRestored = useRef(false);
  useEffect(() => {
    if (!draftKey) return;
    let cancelled = false;
    void (async () => {
      const draft = await stagedDrafts.read(draftKey);
      const left = draft
        ? withoutQueued(
            draft,
            userId ? await outboxClientIds(userId) : new Set<string>(),
          )
        : null;
      const sending = draft?.sending;
      if (sending && left?.textSent) {
        // Its message is in the outbox already; only the text stayed behind.
        const stored = await readDraft(draftKey);
        if (cancelled) return;
        if (sending.text && latestText.current === sending.text) {
          updateText("");
          clearNativeInput();
        }
        if (sending.text && stored === sending.text) onTextChange?.("");
      } else if (sending && left?.items.length === 0) {
        textSendRef.current = sending;
      }
      if (cancelled) return;
      stagedRestored.current = true;
      const items = left?.items ?? [];
      if (items.length > 0) {
        updateStaged((current) =>
          [
            ...items.map((item): Staged => ({
              key: nextUploadKey(),
              media: item.media ?? null,
              ...(item.file ? { file: item.file } : {}),
              name: item.name,
              ...(item.file && isPreviewable(item.file.type)
                ? { previewUri: item.file.uri }
                : {}),
              kind: item.kind,
              ...(item.voiceNote ? { voiceNote: true } : {}),
              ...(item.clientId ? { clientId: item.clientId } : {}),
              upload: { phase: "done", progress: 1 },
            })),
            ...current,
          ].slice(0, MAX_PHOTOS),
        );
        uploadWaiting();
        if (left?.viewOnce) setViewOnce(true);
      } else {
        void saveStaged();
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  function saveStaged(once: boolean = viewOnceRef.current) {
    if (!draftKey || !stagedRestored.current) return Promise.resolve();
    return stagedDrafts.save(
      draftKey,
      toStagedDraft(stagedRef.current, once, sendingRef.current),
    );
  }

  useEffect(() => {
    viewOnceRef.current = viewOnce;
    void saveStaged(viewOnce);
    // Upload progress changes `staged` often and is not worth a write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewOnce]);

  const canMention =
    supports(capabilities, "mentions") && participants.length > 0 && !editing;
  /** The whole-group row is offered below the people, never above them. */
  const mentionAllVisible =
    canMention &&
    mentionQuery !== null &&
    mentionAllAllowed &&
    mentionAllMatches(mentionQuery);

  // The address book is read (and its permission requested) only when the
  // picker actually opens, never on mount.
  const mentionOpen = canMention && mentionQuery !== null;
  useEffect(() => {
    if (!mentionOpen) return;
    let cancelled = false;
    setDeviceContacts(cachedDeviceContacts());
    void loadDeviceContacts().then((contacts) => {
      if (!cancelled) setDeviceContacts(contacts);
    });
    return () => {
      cancelled = true;
    };
  }, [mentionOpen]);

  // Index once per member list/address book, not per keystroke: each entry
  // carries its folded name, resolved saved name and phone digits.
  const mentionIndex = useMemo(
    () => buildMentionIndex(participants, deviceContacts),
    [participants, deviceContacts],
  );
  const mentionSuggestions = useMemo(
    () =>
      canMention && mentionQuery !== null
        ? queryMentionParticipants(mentionIndex, mentionQuery)
        : [],
    [canMention, mentionIndex, mentionQuery],
  );
  const mentionListRows = useMemo<MentionListRow[]>(() => {
    if (!mentionAllVisible && mentionSuggestions.length === 0) return [];
    const rows: MentionListRow[] = [];
    for (const row of mentionRows(
      mentionSuggestions.length,
      mentionAllVisible,
    )) {
      if (row.kind === "all") {
        rows.push({
          kind: "all",
          key: "mention-all",
          active: mentionSuggestions.length === 0,
        });
        continue;
      }
      const suggestion = mentionSuggestions[row.index];
      if (!suggestion) continue;
      rows.push({
        kind: "participant",
        key: suggestion.participant.id,
        active: row.index === 0,
        suggestion,
      });
    }
    return rows;
  }, [mentionAllVisible, mentionSuggestions]);

  /** Open the list only for an `@` that starts a word and has no space after it. */
  function trackMentionQuery(next: string) {
    if (!canMention) {
      setMentionQuery(null);
      return;
    }
    const at = next.lastIndexOf("@");
    if (at === -1) {
      setMentionQuery(null);
      return;
    }
    const before = at === 0 ? " " : next[at - 1] ?? "";
    const token = next.slice(at + 1);
    if (!/\s/.test(before) || /\s/.test(token) || token.length > 32) {
      setMentionQuery(null);
      return;
    }
    setMentionQuery(token);
  }

  function insertMention(participant: ChatParticipant & { name: string }) {
    const next = insertMentionText(text, participant.name);
    if (next === null) return;
    typedSinceSeed.current = true;
    updateText(next);
    if (!editing) onTextChange?.(next);
    setMentions((current) =>
      current.includes(participant.id) ? current : [...current, participant.id],
    );
    setMentionQuery(null);
  }

  /**
   * Draw one row of the virtualized `@` popup. FlashList owns scrolling and
   * cell recycling; the row look, press handling and default-active rules are
   * unchanged from the old plain list.
   */
  function renderMentionRow({ item }: { item: MentionListRow }) {
    if (item.kind === "all") {
      return (
        <Pressable
          onPress={() => {
            tapLight();
            insertMentionAll();
          }}
          accessibilityRole="button"
          accessibilityLabel={t("composer.mentionAll")}
          style={({ pressed }) => [
            styles.mentionRow,
            item.active ? styles.mentionRowActive : null,
            pressed ? styles.mentionRowPressed : null,
          ]}
        >
          <View style={[styles.mentionAvatar, styles.mentionAvatarAll]}>
            <Icon name="users" size={20} color={colors.accentInk} />
          </View>
          <View style={styles.mentionText}>
            <AppText
              variant="body"
              style={styles.mentionName}
              numberOfLines={1}
            >
              {t("composer.mentionAll")}
            </AppText>
            <AppText
              variant="micro"
              color={colors.muted}
              style={styles.mentionSecondary}
              numberOfLines={1}
            >
              {t("composer.mentionAllHint")}
            </AppText>
          </View>
        </Pressable>
      );
    }
    const { suggestion } = item;
    return (
      <Pressable
        onPress={() => {
          tapLight();
          insertMention(suggestion.participant);
        }}
        accessibilityRole="button"
        accessibilityLabel={t("composer.mentionLabel", {
          name: suggestion.primary,
        })}
        style={({ pressed }) => [
          styles.mentionRow,
          item.active ? styles.mentionRowActive : null,
          pressed ? styles.mentionRowPressed : null,
        ]}
      >
        <View
          style={[
            styles.mentionAvatar,
            { backgroundColor: colorForKey(suggestion.participant.id) },
          ]}
        >
          <AppText style={styles.mentionAvatarText}>
            {initials(suggestion.primary)}
          </AppText>
        </View>
        <View style={styles.mentionText}>
          <AppText variant="body" style={styles.mentionName} numberOfLines={1}>
            {suggestion.primary}
          </AppText>
          {suggestion.secondary ? (
            <AppText
              variant="micro"
              color={colors.muted}
              style={styles.mentionSecondary}
              numberOfLines={1}
            >
              {suggestion.secondary}
            </AppText>
          ) : null}
        </View>
      </Pressable>
    );
  }

  /**
   * Insert the literal `@all`: the server expands it for every group member, so
   * there is no participant id to track in `mentions`.
   */
  function insertMentionAll() {
    const next = insertMentionText(text, "all");
    if (next === null) return;
    typedSinceSeed.current = true;
    updateText(next);
    if (!editing) onTextChange?.(next);
    setMentionQuery(null);
  }

  /** Mention only people the text still names; deleting `@Anna` drops it. */
  function activeMentions(nextText: string): string[] {
    return mentions.filter((id) => {
      const participant = participants.find((entry) => entry.id === id);
      const name = participant?.name?.trim();
      return Boolean(name && nextText.includes(`@${name}`));
    });
  }

  /** Apply a staged-list update and keep the synchronous mirror in step. */
  function updateStaged(updater: (current: Staged[]) => Staged[]) {
    const previous = stagedRef.current;
    const next = updater(previous);
    stagedRef.current = next;
    setStaged(next);
    // Progress alone keeps the same items; only a real change is saved.
    const changed =
      next.length !== previous.length ||
      next.some(
        (item, at) =>
          item.key !== previous[at]?.key || item.media !== previous[at]?.media,
      );
    if (changed && mountedRef.current) void saveStaged();
  }

  /** A fresh local key for one staged upload. */
  function nextUploadKey(): string {
    uploadSeq.current += 1;
    return `upload-${uploadSeq.current}`;
  }

  /**
   * Put an asset in the strip before its upload starts, so the thumbnail and
   * its ring are visible for the whole transfer instead of appearing at the
   * end. Returns the key the progress events address.
   */
  function stageUpload(
    asset: UploadAsset,
    kind: MediaKind,
    options: {
      voiceNote?: boolean;
      local?: boolean;
      /**
       * A document or a recording takes the whole strip the moment it is
       * picked, so whatever is added while it uploads stays beside it.
       */
      alone?: boolean;
    } = {},
  ): string {
    const key = nextUploadKey();
    const next: Staged = {
      key,
      media: null,
      file: asset,
      name: asset.name,
      ...(isPreviewable(asset.type) ? { previewUri: asset.uri } : {}),
      kind,
      ...(options.voiceNote ? { voiceNote: true } : {}),
      ...(asset.size !== undefined ? { size: asset.size } : {}),
      upload: options.local ? { phase: "done", progress: 1 } : UPLOAD_START,
    };
    updateStaged((current) =>
      options.alone ? [next] : [...current, next].slice(0, MAX_PHOTOS),
    );
    return key;
  }

  /** An upload hit a dead network: keep the picked file locally for the outbox. */
  function markStagedLocal(key: string) {
    updateStaged((current) =>
      current.map((item) =>
        item.key === key
          ? { ...item, media: null, upload: { phase: "done", progress: 1 } }
          : item,
      ),
    );
  }

  /**
   * Upload one staged file. The transfer is remembered under its local file, so
   * a message sent meanwhile takes it over instead of uploading it twice.
   */
  async function uploadStaged(
    key: string,
    asset: UploadAsset,
    options: { kind: MediaKind; voiceNote?: boolean; join: boolean },
  ): Promise<void> {
    const { join, ...uploadOptions } = options;
    try {
      const running = join ? rememberedUpload(asset.uri) : null;
      const media = await (running ??
        rememberUpload(
          asset.uri,
          uploadAsset(asset, {
            convertImagesToJpeg: latest.current.convertImagesToJpeg,
            ...uploadOptions,
            onProgress: (percent) => {
              applyUpload(key, { type: "progress", percent });
            },
          }),
        ));
      applyUpload(key, { type: "done" }, media);
    } catch (cause) {
      // Already sent or removed: the outbox reports its own outcome.
      if (!stagedRef.current.some((item) => item.key === key)) return;
      if (isNetworkFailure(cause)) {
        // The bytes stay on the phone; the outbox uploads when back.
        markStagedLocal(key);
        return;
      }
      const message =
        cause instanceof Error ? cause.message : t("composer.attachFailed");
      applyUpload(key, { type: "failed", error: message });
      setError(message);
    }
  }

  /**
   * Upload staged files one after another. Whether a file still needs it is
   * decided when its turn comes: it may have been sent, handed to the outbox or
   * removed meanwhile, or the chat may have been left.
   */
  function queueUploads(keys: readonly string[], join = false): Promise<void> {
    return uploadQueue.enqueue(async () => {
      for (const key of keys) {
        const item = stagedRef.current.find((entry) => entry.key === key);
        if (
          !mountedRef.current ||
          !item?.file ||
          item.media ||
          item.upload.phase !== "uploading" ||
          handedOverRef.current.has(key)
        ) {
          continue;
        }
        await uploadStaged(key, item.file, {
          kind: item.kind,
          ...(item.voiceNote ? { voiceNote: true } : {}),
          join,
        });
      }
    });
  }

  /** Upload what waits on the phone. False when there is nothing to upload. */
  function uploadWaiting(): boolean {
    if (latest.current.offline) return false;
    const keys = stagedRef.current
      .filter(
        (item) =>
          item.file &&
          !item.media &&
          item.upload.phase === "done" &&
          !handedOverRef.current.has(item.key),
      )
      .map((item) => item.key);
    if (keys.length === 0) return false;
    restartUploads(keys);
    void queueUploads(keys, true);
    return true;
  }

  function restartUploads(keys: readonly string[]) {
    updateStaged((current) =>
      current.map((item) =>
        keys.includes(item.key) ? { ...item, upload: UPLOAD_START } : item,
      ),
    );
  }

  /** Try a refused upload again from the file that is still on the phone. */
  function retryStaged(key: string) {
    const item = stagedRef.current.find((entry) => entry.key === key);
    if (!item?.file || item.upload.phase !== "failed") return;
    setError(null);
    restartUploads([key]);
    void queueUploads([key]);
  }

  /**
   * Feed one event to a staged item through the reducer. The functional
   * update sees the item's latest state, so a failure keeps the last progress
   * even when progress events were still queued. A removed item is simply not
   * found: a finished upload never resurrects it.
   */
  function applyUpload(key: string, event: UploadEvent, media?: MediaRef) {
    updateStaged((current) =>
      current.map((item) =>
        item.key === key
          ? {
              ...item,
              upload: uploadReducer(item.upload, event),
              ...(media ? { media } : {}),
            }
          : item,
      ),
    );
  }

  /**
   * Upload photos one by one so every ring reports real, per-file progress.
   * The cap is checked against the synchronous staged mirror before anything is
   * staged, and batches are serialized: a native paste during an upload queues
   * behind it instead of starting a second loop or orphaning an upload.
   */
  async function uploadPhotos(assets: UploadAsset[]) {
    if (assets.length === 0) return;
    const batch = planPhotoBatch(assets, stagedRef.current.length, MAX_PHOTOS);
    if (batch.length === 0) return;
    setError(null);
    if (offline) {
      for (const asset of batch) {
        stageUpload(asset, kindForMime(asset.type), { local: true });
      }
      return;
    }
    await queueUploads(
      batch.map((asset) => stageUpload(asset, kindForMime(asset.type))),
    );
  }

  async function attach(source: "photo" | "file" | "voice") {
    setAttachMenu(false);
    setError(null);
    if (source === "photo") {
      // The picker holds both sources: the camera, this phone's gallery, and
      // the photos that already live in ppipac. Wait for the attach sheet to
      // finish closing so two modals are never on screen at once.
      setTimeout(() => setPickerOpen(true), SHEET_CLOSE_MS);
      return;
    }
    try {
      const asset = source === "voice" ? await pickAudio() : await pickDocument();
      if (!asset) return;
      const kind: MediaKind =
        source === "voice" ? "audio" : kindForMime(asset.type);
      const key = stageUpload(asset, kind, { local: offline, alone: true });
      if (!offline) await queueUploads([key]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("composer.attachFailed"));
    }
  }

  /** Several photos from the gallery, uploaded in order. */
  async function attachDevicePhotos() {
    setPickerOpen(false);
    setError(null);
    if (photoRoom <= 0) return;
    try {
      const assets = await openGalleryPicker(photoRoom);
      await uploadPhotos(assets);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("composer.attachFailed"));
    }
  }

  /** One photo or video straight from our in-app camera. */
  async function attachCamera() {
    if (cameraOpeningRef.current) return;
    const fromPicker = pickerOpen;
    setPickerOpen(false);
    setError(null);
    if (photoRoom <= 0) return;
    cameraOpeningRef.current = true;
    try {
      // Let the attachment sheet finish closing before pushing the camera
      // modal, so two modals are never on screen at once.
      if (fromPicker) {
        await new Promise((resolve) => setTimeout(resolve, SHEET_CLOSE_MS));
      }
      if (!mountedRef.current) return;
      let assets: UploadAsset[];
      try {
        assets = await openCameraCapture(photoRoom);
      } finally {
        cameraOpeningRef.current = false;
      }
      if (!mountedRef.current) return;
      if (assets.length === 0) return;
      await uploadPhotos(assets);
    } catch (cause) {
      cameraOpeningRef.current = false;
      if (!mountedRef.current) return;
      setError(cause instanceof Error ? cause.message : t("composer.attachFailed"));
    }
  }

  /**
   * Stage whatever image a paste action produced through the one upload path.
   *
   * The native keyboard/Paste-menu event returns exactly the `UploadAsset`
   * shape the gallery picker would have produced — so a pasted photo gets the
   * same preview, progress bar, cancel and send as a picked one. Every failure
   * lands as one short line; nothing here is a silent no-op.
   */
  async function attachClipboardResult(
    result:
      | { kind: "asset"; asset: UploadAsset }
      | { kind: "refuse"; message: string },
  ) {
    if (editing) return;
    if (photoBatchRoom(stagedRef.current.length) <= 0) {
      setError(t("composer.maxTenPhotos"));
      return;
    }
    if (result.kind === "refuse") {
      setError(result.message);
      return;
    }
    try {
      await uploadPhotos([result.asset]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("composer.attachFailed"));
    }
  }

  /**
   * Image paste from the keyboard/system Paste menu. Native already copied the
   * bytes into cache/clipboard-paste/ and emits the same result shape; route it
   * through attachClipboardResult so preview, progress, size/type caps, errors
   * and send match the gallery picker.
   */
  function handleNativeImagePaste(event: ClipboardPasteEvent) {
    const decision = acceptImagePasteEvent(
      event,
      lastImagePaste.current,
      Date.now(),
    );
    if (!decision.accept) return;
    lastImagePaste.current = decision.stamp;
    const result = clipboardPasteEventResult(event);
    if (!result) return;
    setAttachMenu(false);
    setError(null);
    void attachClipboardResult(result);
  }
  imagePasteHandler.current = handleNativeImagePaste;

  // Listen only while the chat field is focused (and can take a photo); the
  // native module itself only emits after an explicit paste action.
  useEffect(() => {
    if (!imageInputFocused || Boolean(editing) || !canPhoto) return;
    lastImagePaste.current = null;
    let cancelled = false;
    let subscription: { remove: () => void } | null = null;
    void subscribeClipboardImagePaste((event) => {
      imagePasteHandler.current(event);
    }).then((next) => {
      if (cancelled) next?.remove();
      else subscription = next;
    });
    return () => {
      cancelled = true;
      subscription?.remove();
      subscription = null;
    };
  }, [imageInputFocused, editing, canPhoto]);

  /** Photos that already live in ppipac; no upload, just reference them. */
  function attachExistingPhotos(media: MediaRef[]) {
    setError(null);
    updateStaged((current) => {
      const next = [...current];
      const seen = new Set(
        next.flatMap((entry) => (entry.media ? [entry.media.id] : [])),
      );
      for (const item of media) {
        if (next.length >= MAX_PHOTOS) break;
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        next.push({
          key: `media:${item.id}`,
          media: item,
          name: item.file_name ?? "photo",
          kind: item.kind,
          upload: { phase: "done", progress: 1 },
        });
      }
      return next;
    });
  }

  function removeStaged(index: number) {
    const next = stagedRef.current.filter((_, at) => at !== index);
    updateStaged(() => next);
    if (next.length === 0) setViewOnce(false);
  }

  async function startRecording() {
    setAttachMenu(false);
    setError(null);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setError(t("composer.micDenied"));
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      const startedAt = Date.now();
      recorder.record();
      recordingClockRef.current = createRecordingClock(startedAt);
      recordingSamplesRef.current = [];
      recordingSmoothRef.current = 0;
      recordingWarnedRef.current = false;
      setMeterBars([]);
      setRecordingElapsedMs(0);
      setRecordingPausedAt(null);
      recordingRef.current = true;
      setRecording(true);
    } catch {
      setError(t("composer.recordingFailed"));
      setRecordingPausedAt(null);
      setRecordingElapsedMs(0);
      setMeterBars([]);
      recordingSamplesRef.current = [];
      recordingSmoothRef.current = 0;
      recordingWarnedRef.current = false;
      recordingRef.current = false;
      setRecording(false);
    }
  }

  function pauseRecording() {
    if (!recording || recordingPaused) return;
    try {
      recorder.pause();
      // Freeze our own clock too: native duration excludes pauses, and the
      // same rule keeps the displayed clock and uploaded duration honest.
      const now = Date.now();
      recordingClockRef.current = pauseRecordingClock(
        recordingClockRef.current,
        now,
      );
      const elapsed = elapsedRecordingMs(recordingClockRef.current, now);
      setRecordingPausedAt(elapsed);
      setRecordingElapsedMs(elapsed);
    } catch {
      setError(t("composer.recordingFailed"));
    }
  }

  function resumeRecording() {
    if (!recording || !recordingPaused) return;
    try {
      recorder.record();
      recordingClockRef.current = resumeRecordingClock(
        recordingClockRef.current,
        Date.now(),
      );
      setRecordingPausedAt(null);
    } catch {
      setError(t("composer.recordingFailed"));
    }
  }

  async function stopRecording(discard: boolean, auto: boolean = false) {
    if (!recording || !recordingRef.current) return;
    const durationMs = Math.round(
      elapsedRecordingMs(recordingClockRef.current, Date.now()),
    );
    if (!discard && !auto && !isRecordingLongEnough(durationMs)) {
      warn();
      return;
    }
    const waveform = serializeRecordingWaveform(recordingSamplesRef.current);
    recordingRef.current = false;
    setRecording(false);
    setRecordingPausedAt(null);
    setRecordingElapsedMs(0);
    setMeterBars([]);
    recordingSamplesRef.current = [];
    recordingSmoothRef.current = 0;
    recordingWarnedRef.current = false;
    try {
      await recorder.stop();
      const uri = recorder.uri;
      await setAudioModeAsync({ allowsRecording: false });
      if (discard || !uri) return;
      const asset = {
        uri,
        name: `voice-note-${Date.now()}.m4a`,
        type: "audio/mp4",
        ...(Number.isFinite(durationMs) && durationMs > 0 ? { durationMs } : {}),
        ...(waveform.length > 0 ? { waveform } : {}),
      };
      const key = stageUpload(asset, "audio", {
        voiceNote: true,
        local: offline,
        alone: true,
      });
      if (!offline) await queueUploads([key]);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("composer.recordingFailed"),
      );
    }
  }
  stopRecordingRef.current = stopRecording;

  /**
   * Sample `status.metering` (dBFS) and the pause-aware clock at ~10 Hz while
   * recording. Paused takes stop this interval, freezing both the waveform and
   * the timers; resuming restarts it with the accumulated clock.
   */
  useEffect(() => {
    if (!recording || recordingPaused) return;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      const now = Date.now();
      const elapsed = elapsedRecordingMs(recordingClockRef.current, now);
      setRecordingElapsedMs(elapsed);
      let metering: number | undefined;
      try {
        metering = recorder.getStatus().metering;
      } catch {
        metering = undefined;
      }
      const level = smoothMeterLevel(
        recordingSmoothRef.current,
        dbfsToLevel(metering),
      );
      recordingSmoothRef.current = level;
      const samples = appendMeterSample(recordingSamplesRef.current, level);
      recordingSamplesRef.current = samples;
      setMeterBars(latestMeterBars(samples, RECORDING_BARS));
      if (shouldWarnRecordingLimit(elapsed) && !recordingWarnedRef.current) {
        recordingWarnedRef.current = true;
        warn();
      }
      if (shouldAutoStopRecording(elapsed)) {
        setRecordingElapsedMs(RECORDING_MAX_MS);
        void stopRecordingRef.current(false, true);
      }
    };
    tick();
    const id = setInterval(tick, RECORDING_SAMPLE_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [recording, recordingPaused, recorder]);

  /**
   * One body per photo. The server and WhatsApp both take a single media id
   * per message, so a batch becomes a short run of messages: the caption and
   * the reply belong to the first one, the rest follow in the order they were
   * picked.
   */
  function stagedReadyNow(): Staged[] {
    return stagedRef.current.filter(isSendableStaged);
  }

  /**
   * Synchronous submit eligibility: reads the live text/staged/upload/recording
   * mirrors instead of the render snapshot, so queued taps after a draft was
   * cleared or a send started can never re-submit the same content.
   */
  function canSubmitNow(): boolean {
    if (inFlightRef.current) return false;
    if (recordingRef.current) return false;
    if (editing?.deleted) return false;
    return sendText(latestText.current).length > 0 || stagedReadyNow().length > 0;
  }

  function buildBodies(): BetaMessageCreate[] {
    const rawText = latestText.current;
    const trimmed = sendText(rawText);
    const mentioned = activeMentions(rawText);
    const ready = stagedReadyNow();
    const privateSnapshot = privateReplySnapshotForTarget(replyTo);
    const privateFields = privateReplySendFields(privateSnapshot);
    // A private reply without a source id degrades to the clean text quote
    // instead of silently posting an empty quote or normal `reply_to`.
    const privateFallbackText =
      privateSnapshot && !privateFields
        ? privateReplyFallbackBodyText(privateSnapshot, trimmed)
        : null;
    const bodyText = privateFallbackText ?? trimmed;
    // The checkbox applies only to the first staged item, and only to kinds
    // WhatsApp can actually send as view-once (photo, video or audio).
    const firstKind = ready[0]?.kind;
    const markViewOnce =
      viewOnce &&
      viewOnceAllowed &&
      (firstKind === "image" || firstKind === "video" || firstKind === "audio");
    const replyFields = privateFields
      ? privateFields
      : replyTo && !privateSnapshot
        ? { reply_to: replyTo.id }
        : {};
    const base = {
      ...replyFields,
      ...(markViewOnce ? { view_once: true } : {}),
      ...(mentioned.length > 0 ? { mentions: mentioned } : {}),
    };
    if (ready.length === 0) {
      return [
        {
          ...(bodyText ? { text: bodyText } : {}),
          ...base,
        } as BetaMessageCreate,
      ];
    }
    return ready.map((item, index) => ({
      ...(index === 0 && bodyText ? { text: bodyText } : {}),
      ...(item.media ? { media_ids: [item.media.id] } : {}),
      ...(index === 0 ? base : {}),
    } as BetaMessageCreate));
  }

  /**
   * Take what was sent out of the composer. A queued send clears it only once
   * its files are saved, so whatever was typed or attached meanwhile stays.
   * `sentText` is null when the message with the text did not make it.
   */
  function clearDraft(sentText: string | null, sentKeys: readonly string[]) {
    updateStaged((current) => withoutSent(current, sentKeys));
    if (sentText === null) {
      void saveStaged();
      return;
    }
    if (mountedRef.current && !latest.current.editing) {
      // Sending is still "the user has typed here": an emptied field must stay
      // empty even if the store echoes something back a tick later. updateText
      // advances the synchronous mirror so a queued submit sees an empty draft.
      typedSinceSeed.current = true;
      const rest = textAfterSend(latestText.current, sentText);
      guardSentEcho();
      updateText(rest);
      if (rest === "") {
        clearNativeInput();
        setMentions([]);
      } else {
        syncNativeInput(rest);
      }
      onTextChange?.(rest);
      onTyping(false);
    } else {
      // The chat was left, or the field now holds an edited message: only the
      // stored draft still has the sent text, perhaps with newer words.
      onTextChange?.(textAfterSend(getDraft(draftKey), sentText));
    }
    void saveStaged(false);
    setViewOnce(false);
    setError(null);
    setMentionQuery(null);
  }

  function submit() {
    if (!canSubmitNow()) return;
    const submission = submitDraft();
    // Every send is persisted through the outbox now, so a chat reopen while
    // the local handoff is still saving waits for that handoff to settle.
    if (draftKey) stagedDrafts.trackSubmission(draftKey, submission);
  }

  async function submitDraft() {
    // Sending always goes through the persistent outbox (online or offline);
    // editing still needs a server round-trip and keeps the draft so nothing
    // typed is lost.
    if (offline && editing) {
      setError(offlineCopy("edit-message"));
      return;
    }
    const trimmed = sendText(latestText.current);
    if (editing) {
      if (!trimmed) return;
      onEditSubmit(trimmed);
      typedSinceSeed.current = true;
      guardSentEcho();
      updateText("");
      clearNativeInput();
      onTyping(false);
      return;
    }

    // Latch synchronously before any state update or await: later queued taps
    // see `inFlightRef` (and the cleared draft) immediately.
    inFlightRef.current = true;
    setSending(true);
    try {
      // Capture the staged items before clearDraft empties the strip so each
      // body's optimistic bubble is drawn as the right kind (video, voice...)
      // and offline picks hand their local file to the chat outbox.
      const readyItems = stagedReadyNow();
      const sentText = latestText.current;
      const sentKeys = readyItems.map((item) => item.key);
      const draftBodies = buildBodies();
      if (draftBodies.length === 0) return;
      // A repeated send of the same draft reuses its ids, so neither the outbox
      // nor the server takes it twice. An id belongs to one attachment, not to
      // a position: the strip may change between two tries.
      const ids =
        readyItems.length > 0
          ? readyItems.map((item) => item.clientId ?? createClientId())
          : [
              textSendRef.current?.text === sentText
                ? textSendRef.current.clientId
                : createClientId(),
            ];
      const bodies = draftBodies.map((body, index) => ({
        ...body,
        client_id: ids[index] ?? createClientId(),
      }));
      // Every draft is persisted in the outbox before it leaves the composer:
      // the bubble appears immediately, while the network send and any retry
      // happen asynchronously in the runner. The composer only waits for this
      // local handoff (entry + media copies), never for a network response.
      const releaseReplyIfSpent = () => {
        /*
         * The reply is spent the moment its message exists (the optimistic
         * insert happens synchronously inside `onSend`), not when the network
         * settles: a later failure leaves the bubble to retry, and that retry
         * carries its own `reply_to`. Releasing it with the cleared draft also
         * drops the banner's height from the measured dock in the same frame.
         */
        // Another reply may have been started while this one was being saved.
        if (latest.current.replyTo?.id !== replyTo?.id) return;
        if (
          replyReducer(
            { target: replyTo },
            { type: "send", created: bodies.length > 0 },
          ).target === null
        ) {
          onCancelReply();
        }
      };
      const finishSubmit = () => {
        // The same words sent again are a new message.
        textSendRef.current = null;
        clearDraft(sentText, sentKeys);
        releaseReplyIfSpent();
        kickSendAnimation();
      };
      for (const key of sentKeys) handedOverRef.current.add(key);
      const sending = { text: sentText, clientId: bodies[0]!.client_id };
      sendingRef.current = sending;
      if (readyItems.length === 0) textSendRef.current = sending;
      updateStaged((current) =>
        current.map((item) => {
          const at = sentKeys.indexOf(item.key);
          return at === -1 ? item : { ...item, clientId: ids[at] };
        }),
      );
      // Stored before the outbox gets anything: if the app is closed in
      // between, the ids tell what was queued already.
      await saveStaged();
      const results: DraftHandoffResult[] = [];
      for (let index = 0; index < bodies.length; index += 1) {
        const body = bodies[index]!;
        const item = readyItems[index];
        const mediaHint: OptimisticMediaHint | undefined = item
          ? {
              kind: item.kind,
              ...(item.voiceNote ? { voiceNote: true } : {}),
            }
          : undefined;
        const file = item?.media === null ? item.file : undefined;
        const localMedia: ComposerLocalMedia | undefined =
          item && file
            ? {
                asset: file,
                kind: item.kind,
                ...(item.voiceNote ? { voiceNote: true } : {}),
                ...(body.view_once ? { viewOnce: true } : {}),
                ...(typeof file.width === "number" ? { width: file.width } : {}),
                ...(typeof file.height === "number"
                  ? { height: file.height }
                  : {}),
                ...(typeof file.durationMs === "number"
                  ? { durationMs: file.durationMs }
                  : {}),
              }
            : undefined;
        // The outbox waits for the transfer that is already running.
        if (file) handOffUpload(body.client_id, file.uri);
        else if (item?.file) forgetUpload(item.file.uri);
        // Hand each body off in pick order. The chat screen inserts the
        // optimistic bubble synchronously and resolves after persisting the
        // local outbox entry; its network send/retry stays in the runner.
        try {
          await onSend(body, mediaHint, localMedia, true);
          results.push({ ok: true });
        } catch (cause) {
          results.push({ ok: false, reason: cause });
        }
      }
      sendingRef.current = null;
      const summary = summarizeDraftHandoff(results, sentKeys, sentText);
      if (summary.allSaved) {
        finishSubmit();
      } else {
        // What the outbox took is on its way; only the rest stays here.
        clearDraft(summary.clearText, summary.clearedKeys);
        if (summary.firstSaved) releaseReplyIfSpent();
        for (const key of summary.keptKeys) handedOverRef.current.delete(key);
        void queueUploads(summary.keptKeys, true);
        const message =
          summary.error instanceof Error && summary.error.message
            ? summary.error.message
            : t("composer.attachFailed");
        setError(message);
      }
    } finally {
      inFlightRef.current = false;
      setSending(false);
    }
  }

  async function schedule(at: Date) {
    if (!onSchedule) return;
    if (offline) {
      setError(offlineCopy("send-message"));
      return;
    }
    if (
      sendText(latestText.current).length === 0 &&
      stagedReadyNow().length === 0
    ) {
      setError(t("composer.nothingToSchedule"));
      return;
    }
    if (stagedReadyNow().some((item) => !item.media)) {
      uploadWaiting();
      setError(t("composer.scheduleNeedsUpload"));
      return;
    }
    const bodies = buildBodies();
    clearDraft(
      latestText.current,
      stagedReadyNow().map((item) => item.key),
    );
    for (const body of bodies) {
      await onSchedule(body, at);
    }
  }

  return (
    <Animated.View style={[styles.root, rootStyle]}>
      {serverLocal ? (
        <View style={styles.localNote}>
          <AppText variant="micro">
            <AppText variant="micro" color={colors.ink} style={styles.localTitle}>
              {t("composer.staysOnServerTitle")}
            </AppText>{" "}
            {supports(capabilities, "media")
              ? t("composer.staysOnServerMedia")
              : t("composer.staysOnServerText")}
          </AppText>
        </View>
      ) : null}

      {replyTo ? (
        <Animated.View
          layout={reduced ? undefined : LAYOUT_SETTLE}
          entering={reduced ? undefined : FADE_IN_FAST}
          exiting={reduced ? undefined : FADE_OUT_FAST}
        >
          <View style={styles.context}>
            <View style={styles.contextBody}>
              {privateReplySnapshotForTarget(replyTo) ? (
                <>
                  <AppText
                    variant="micro"
                    color={colors.ink}
                    style={styles.contextTitle}
                    numberOfLines={1}
                  >
                    {privateReplyBannerTitle(
                      privateReplySnapshotForTarget(replyTo)!,
                    )}
                  </AppText>
                  <AppText variant="micro" numberOfLines={1}>
                    {privateReplyBannerSnippet(
                      privateReplySnapshotForTarget(replyTo)!,
                    )}
                  </AppText>
                </>
              ) : (
                <>
                  <AppText
                    variant="micro"
                    color={colors.ink}
                    style={styles.contextTitle}
                  >
                    {t("composer.replyTo", {
                      target:
                        replyTo.direction === "outgoing"
                          ? t("composer.yourMessage")
                          : chatTitle,
                    })}
                  </AppText>
                  <AppText variant="micro" numberOfLines={1}>
                    {messageSnippet(replyTo)}
                  </AppText>
                </>
              )}
            </View>
            <IconButton
              icon="close"
              label={t("composer.cancelReply")}
              size={16}
              color={colors.moss}
              onPress={onCancelReply}
            />
          </View>
        </Animated.View>
      ) : null}

      {editing ? (
        <View style={styles.context}>
          <View style={styles.contextBody}>
            <AppText variant="micro" color={colors.ink} style={styles.contextTitle}>
              {t("composer.editingMessage")}
            </AppText>
            <AppText variant="micro" numberOfLines={1}>
              {editing.text ?? ""}
            </AppText>
          </View>
          <IconButton
            icon="close"
            label={t("composer.cancelEdit")}
            size={16}
            color={colors.moss}
            onPress={() => {
              onCancelEdit();
              updateText("");
            }}
          />
        </View>
      ) : null}

      {strip.length > 0 ? (
        <Animated.View
          layout={reduced ? undefined : LAYOUT_SETTLE}
          entering={reduced ? undefined : FADE_IN_FAST}
          exiting={reduced ? undefined : FADE_OUT_FAST}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.stagedRow}
            style={styles.stagedScroll}
          >
          {strip.map((item, index) => {
            const visual = item.previewUri
              ? { uri: item.previewUri }
              : item.kind === "image" && item.media
                ? imageSource(item.media.id, { thumbnail: true })
                : null;
            const busy = item.upload.phase === "uploading";
            const failed = item.upload.phase === "failed";
            /** Only files that went through this composer get an outcome badge. */
            const fresh = item.previewUri !== undefined;
            return visual ? (
              <View key={item.key} style={styles.stagedThumb}>
                <Image
                  source={visual}
                  style={styles.stagedImage}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  recyclingKey={item.media ? `${item.media.id}:thumb` : item.key}
                  accessibilityIgnoresInvertColors
                />
                {/* pointerEvents none: remove stays tappable under the ring. */}
                {busy || failed || fresh ? (
                  <UploadPreview size={44} state={item.upload} />
                ) : null}
                {failed ? (
                  <Pressable
                    onPress={() => {
                      tapLight();
                      retryStaged(item.key);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`${t("composer.uploadFailed")}. ${t("common.tryAgain")}`}
                    style={StyleSheet.absoluteFill}
                  />
                ) : null}
                <Pressable
                  onPress={() => {
                    tapLight();
                    removeStaged(index);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t("composer.removeAttachment")}
                  hitSlop={12}
                  style={styles.stagedRemove}
                >
                  <Icon name="close" size={11} color={colors.text} />
                </Pressable>
                {viewOnce && index === 0 ? (
                  <View style={styles.onceChip}>
                    <AppText variant="micro" color={colors.accent}>
                      1×
                    </AppText>
                  </View>
                ) : null}
              </View>
            ) : (
              <View key={item.key} style={styles.stagedChip}>
                <View style={styles.stagedTile}>
                  <Icon name={stagedGlyph(item.kind)} size={18} color={colors.text} />
                </View>
                <View style={styles.stagedBody}>
                  <AppText variant="micro" color={colors.text} numberOfLines={1}>
                    {item.name}
                  </AppText>
                  {busy ? (
                    <ProgressBar
                      value={ringFraction(item.upload)}
                      height={3}
                      live
                      label={t("composer.uploadingName", { name: item.name })}
                    />
                  ) : failed ? (
                    <AppText variant="micro" color={colors.danger}>
                      {t("composer.uploadFailed")}
                    </AppText>
                  ) : (
                    <AppText variant="micro">
                      {formatBytes(item.media?.size_bytes ?? item.file?.size ?? item.size ?? 0)}
                    </AppText>
                  )}
                </View>
                {failed ? (
                  <TextButton
                    onPress={() => retryStaged(item.key)}
                    color={colors.danger}
                  >
                    {t("common.tryAgain")}
                  </TextButton>
                ) : null}
                <IconButton
                  icon="close"
                  label={t("composer.removeAttachment")}
                  size={14}
                  color={colors.muted}
                  onPress={() => removeStaged(index)}
                />
              </View>
            );
          })}
          {canPhoto && photoRoom > 0 && !uploading ? (
            <Pressable
              onPress={() => {
                tapLight();
                setPickerOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel={t("composer.addMorePhotos")}
              style={({ pressed }) => [
                styles.addTile,
                pressed ? { opacity: 0.7 } : null,
              ]}
            >
              <Icon name="image" size={20} color={colors.mutedStrong} />
            </Pressable>
          ) : null}
          </ScrollView>
        </Animated.View>
      ) : null}

      {upload ? (
        <View style={styles.upload}>
          <ProgressBar
            value={upload.progress / 100}
            height={4}
            live
            label={t("composer.uploadingAttachment")}
          />
          <AppText variant="micro">
            {upload.total > 1
              ? t("composer.uploadingOf", {
                  index: upload.index,
                  total: upload.total,
                  progress: upload.progress,
                })
              : t("composer.uploadingProgress", { progress: upload.progress })}
          </AppText>
          <AppText variant="micro">{t("composer.sendWhileUploading")}</AppText>
        </View>
      ) : null}

      {recording ? (
        <View style={styles.recordingWrap}>
          <View
            style={[
              styles.recordingBar,
              recordingPaused ? styles.recordingBarPaused : null,
            ]}
          >
            <Pressable
              onPress={() => {
                tapLight();
                void stopRecording(true);
              }}
              accessibilityRole="button"
              accessibilityLabel={t("composer.cancelRecording")}
              hitSlop={8}
              style={({ pressed }) => [
                styles.recordingTrash,
                pressed ? { opacity: 0.6 } : null,
              ]}
            >
              <Icon name="trash" size={18} color={colors.danger} />
            </Pressable>

            <View
              style={styles.recordingWaveWrap}
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <View style={styles.recordingWave}>
                {recordingSilent ? (
                  <Animated.View
                    style={[
                      styles.recordingIdleBar,
                      idlePulseStyle,
                      recordingPaused ? styles.recordingIdleBarPaused : null,
                    ]}
                  />
                ) : (
                  meterBars.map((level, index) => (
                    <View
                      key={index}
                      style={[
                        styles.recordingWaveBar,
                        {
                          height: Math.max(4, Math.round(4 + level * 22)),
                          opacity: recordingPaused
                            ? 0.35
                            : 0.5 + level * 0.5,
                          backgroundColor: recordingPaused
                            ? colors.muted
                            : colors.accent,
                        },
                      ]}
                    />
                  ))
                )}
              </View>
              {recordingPaused ? (
                <View
                  style={styles.recordingPausedOverlay}
                  accessibilityLiveRegion="polite"
                >
                  <View style={styles.recordingPausedChip}>
                    <Icon name="pause" size={10} color={colors.ink} />
                    <AppText
                      variant="micro"
                      color={colors.ink}
                      style={styles.recordingPausedLabel}
                    >
                      {t("composer.recordingPaused")}
                    </AppText>
                  </View>
                </View>
              ) : null}
            </View>

            <View
              style={styles.recordingClock}
              accessible
              accessibilityLabel={t("composer.recordingClockLabel", {
                elapsed: recordingCountdownState.elapsed,
                remaining: recordingCountdownState.remaining,
              })}
              accessibilityLiveRegion="none"
            >
              <AppText
                variant="micro"
                color={recordingPaused ? colors.muted : colors.ink}
                style={styles.recordingElapsed}
              >
                {recordingCountdownState.elapsed}
              </AppText>
              <AppText
                variant="micro"
                color={colors.muted}
                style={styles.recordingRemaining}
                accessibilityLabel={t("composer.recordingRemaining", {
                  remaining: recordingCountdownState.remaining,
                })}
              >
                {recordingCountdownState.remaining}
              </AppText>
            </View>

            <Pressable
              onPress={() => {
                tapLight();
                if (recordingPaused) resumeRecording();
                else pauseRecording();
              }}
              accessibilityRole="button"
              accessibilityLabel={
                recordingPaused
                  ? t("composer.resumeRecording")
                  : t("composer.pauseRecording")
              }
              accessibilityState={{ selected: recordingPaused }}
              hitSlop={8}
              style={({ pressed }) => [
                styles.recordingPauseButton,
                recordingPaused ? styles.recordingPauseButtonActive : null,
                pressed ? { opacity: 0.6 } : null,
              ]}
            >
              <Icon
                name={recordingPaused ? "play" : "pause"}
                size={16}
                color={recordingPaused ? colors.accentInk : colors.ink}
              />
            </Pressable>

            <Pressable
              onPress={() => {
                if (recordingTooShort) {
                  warn();
                  return;
                }
                tapLight();
                void stopRecording(false);
              }}
              disabled={recordingTooShort}
              accessibilityRole="button"
              accessibilityLabel={t("composer.stopRecording")}
              accessibilityState={{ disabled: recordingTooShort }}
              hitSlop={8}
              style={({ pressed }) => [
                styles.recordingSendButton,
                recordingTooShort ? styles.recordingSendDisabled : null,
                pressed && !recordingTooShort ? { opacity: 0.8 } : null,
              ]}
            >
              <Icon
                name="arrowUp"
                size={18}
                color={recordingTooShort ? colors.muted : colors.accentInk}
              />
            </Pressable>
          </View>
          {recordingTooShort ? (
            <AppText
              variant="micro"
              color={colors.muted}
              style={styles.recordingHint}
              accessibilityLiveRegion="polite"
            >
              {t("composer.recordingTooShort")}
            </AppText>
          ) : recordingCountdownState.remainingMs <= 0 ? (
            <AppText
              variant="micro"
              color={colors.muted}
              style={styles.recordingHint}
              accessibilityLiveRegion="polite"
            >
              {t("composer.recordingMaxReached")}
            </AppText>
          ) : null}
        </View>
      ) : null}

      <Sheet visible={attachMenu} onClose={() => setAttachMenu(false)}>
        <View style={styles.attachSheet}>
          <AppText variant="section">{t("composer.attach")}</AppText>
          <View style={styles.attachGrid}>
            {canPhoto ? (
              <AttachTile
                icon="image"
                label={t("composer.photo")}
                onPress={() => void attach("photo")}
              />
            ) : null}
            {canFile ? (
              <AttachTile
                icon="document"
                label={t("composer.file")}
                onPress={() => void attach("file")}
              />
            ) : null}
            {canVoice ? (
              <AttachTile
                icon="audio"
                label={t("composer.audioFile")}
                onPress={() => void attach("voice")}
              />
            ) : null}
            {canPoll ? (
              <AttachTile
                icon="poll"
                label={t("composer.poll")}
                onPress={() => {
                  setAttachMenu(false);
                  setTimeout(onCreatePoll, SHEET_CLOSE_MS);
                }}
              />
            ) : pollReadOnly ? (
              <AttachTile
                icon="poll"
                label={t("composer.pollUnavailable")}
                disabled
                onPress={() => {}}
              />
            ) : null}
            {onSchedule && !editing ? (
              <AttachTile
                icon="clock"
                label={t("composer.sendLater")}
                disabled={uploading || recording}
                onPress={() => {
                  setAttachMenu(false);
                  setTimeout(() => setScheduleOpen(true), SHEET_CLOSE_MS);
                }}
              />
            ) : null}
          </View>
          {pollReadOnly ? (
            <AppText variant="micro" color={colors.muted}>
              {t("composer.pollUnavailableHint")}
            </AppText>
          ) : null}
        </View>
      </Sheet>

      {mentionListRows.length > 0 ? (
        <View style={styles.mentions}>
          <FlashList
            data={mentionListRows}
            keyExtractor={mentionRowKey}
            getItemType={mentionRowType}
            renderItem={renderMentionRow}
            ItemSeparatorComponent={MentionSeparator}
            style={{ height: mentionListHeight(mentionListRows.length) }}
            contentContainerStyle={styles.mentionList}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            nestedScrollEnabled
          />
        </View>
      ) : null}

      {recording ? null : (
      <View style={styles.inputRow}>
        {/*
         * One capsule, full remaining width, holding the field and — at its own
         * right edge — the paperclip and the camera. Nothing sits left of it.
         * The glyph boxes are a full 44 pt so the touch target stays legal
         * while the drawing inside them stays small; they are plain siblings of
         * the field (no absolute layer, no hitSlop), so a tap on the middle of
         * the pill always reaches the TextInput.
         */}
        <View style={styles.inputPill}>
          <TextInput
            ref={inputRef}
            value={text}
            onChangeText={(next) => {
              const now = Date.now();
              if (isStaleDraftEcho(next, sentEchoRef.current, now)) {
                // A late native event carrying the just-sent value: swallow
                // the echo and put the native field back on the live JS value
                // (empty right after send, or a newer draft already typed).
                syncNativeInput(latestText.current);
                return;
              }
              // The guard only matters inside its short window; keep it for
              // the whole window so an echo after the first new character is
              // still caught, then drop the stale reference.
              const guard = sentEchoRef.current;
              if (guard && now - guard.at > STALE_DRAFT_ECHO_MS) {
                sentEchoRef.current = null;
              }
              typedSinceSeed.current = true;
              updateText(next);
              if (!editing) onTextChange?.(next);
              if (next.length > 0) onTyping();
              trackMentionQuery(next);
            }}
            placeholder={
              editing
                ? t("composer.editMessage")
                : staged.length > 0
                  ? t("composer.caption")
                  : t("composer.writeMessage")
            }
            placeholderTextColor={composerPlaceholder}
            accessibilityLabel={
              editing ? t("composer.editMessageText") : t("composer.messageText")
            }
            multiline
            maxLength={8000}
            style={styles.input}
            textAlignVertical="top"
            selectionColor={colors.accent}
            editable={!recording}
            onFocus={() => setImageInputFocused(true)}
            onBlur={() => {
              setImageInputFocused(false);
              onTyping(false);
            }}
            experimental_acceptDragAndDropTypes={
              Platform.OS === "android" && canPhoto && !editing && photoRoom > 0
                ? IMAGE_PASTE_TYPES
                : undefined
            }
          />
          {canAttach ? (
            <Pressable
              onPress={() => {
                if (uploading || editing) return;
                tapLight();
                setAttachMenu((value) => !value);
              }}
              disabled={uploading || Boolean(editing)}
              accessibilityRole="button"
              accessibilityLabel={t("composer.attachFile")}
              accessibilityState={{ disabled: uploading || Boolean(editing) }}
              style={({ pressed }) => [
                styles.pillGlyph,
                pressed ? { opacity: 0.6 } : null,
                uploading || editing ? { opacity: 0.35 } : null,
              ]}
            >
              <Icon name="attach" size={20} color={colors.mutedStrong} />
            </Pressable>
          ) : null}
          {canPhoto ? (
            <Pressable
              onPress={() => {
                if (uploading || editing || photoRoom <= 0) return;
                tapLight();
                void attachCamera();
              }}
              disabled={uploading || Boolean(editing) || photoRoom <= 0}
              accessibilityRole="button"
              accessibilityLabel={t("composer.camera")}
              accessibilityState={{
                disabled: uploading || Boolean(editing) || photoRoom <= 0,
              }}
              style={({ pressed }) => [
                styles.pillGlyph,
                pressed ? { opacity: 0.6 } : null,
                uploading || editing || photoRoom <= 0 ? { opacity: 0.35 } : null,
              ]}
            >
              <Icon name="camera" size={20} color={colors.mutedStrong} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.actionSlot}>
          <Animated.View
            style={[styles.actionLayer, micStyle]}
            pointerEvents={action === "mic" ? "auto" : "none"}
            accessibilityElementsHidden={action !== "mic"}
            importantForAccessibility={
              action === "mic" ? "auto" : "no-hide-descendants"
            }
          >
            <Pressable
              onPress={() => {
                if (uploading) return;
                tapLight();
                if (recording) void stopRecording(false);
                else void startRecording();
              }}
              disabled={uploading}
              accessibilityRole="button"
              accessibilityLabel={
                recording ? t("composer.stopRecording") : t("composer.voiceNote")
              }
              accessibilityState={{ disabled: uploading }}
              style={({ pressed }) => [
                styles.action,
                uploading ? styles.actionIdle : styles.actionLive,
                pressed ? { opacity: 0.8 } : null,
              ]}
            >
              <Icon
                name="mic"
                size={19}
                color={uploading ? colors.muted : sendInk}
              />
            </Pressable>
          </Animated.View>
          <Animated.View
            style={[styles.actionLayer, sendStyle, sendKickStyle]}
            pointerEvents={action === "send" ? "auto" : "none"}
            accessibilityElementsHidden={action !== "send"}
            importantForAccessibility={
              action === "send" ? "auto" : "no-hide-descendants"
            }
          >
            <PressableScale
              onPress={submit}
              disabled={sendDisabled}
              accessibilityRole="button"
              accessibilityLabel={sendAccessibilityLabel}
              accessibilityState={{ disabled: sendDisabled, busy: sending }}
              hitSlop={4}
              pressedScale={0.9}
              style={[
                styles.action,
                !sendDisabled ? styles.actionLive : styles.actionIdle,
              ]}
            >
              {sending && !editing ? (
                <ActivityIndicator size="small" color={colors.muted} />
              ) : (
                <Icon
                  name={editing ? "check" : "arrowUp"}
                  size={19}
                  color={!sendDisabled ? sendInk : colors.muted}
                />
              )}
            </PressableScale>
          </Animated.View>
        </View>
      </View>
      )}

      {staged.length > 0 &&
      !editing &&
      viewOnceAllowed &&
      (staged[0]?.kind === "image" ||
        staged[0]?.kind === "video" ||
        staged[0]?.kind === "audio") ? (
        <Checkbox
          checked={viewOnce}
          onChange={setViewOnce}
          label={t("composer.sendViewOnce")}
          style={styles.onceRow}
        >
          <AppText variant="micro">
            {preferences["archive.keep_view_once"] !== false
              ? t("composer.viewOnceKept")
              : t("composer.viewOnceDeleted")}
          </AppText>
        </Checkbox>
      ) : null}

      {error ? (
        <View style={styles.error}>
          <Notice tone={isOfflineNotice(error) ? "offline" : "danger"}>{error}</Notice>
        </View>
      ) : null}

      <MediaPicker
        visible={pickerOpen}
        limit={photoRoom}
        onClose={() => setPickerOpen(false)}
        onAdd={attachExistingPhotos}
        onAddFiles={(assets) => void uploadPhotos(assets)}
        onCamera={() => void attachCamera()}
        onPhone={() => void attachDevicePhotos()}
      />

      <ScheduleSheet
        visible={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        title={t("composer.sendLater")}
        subtitle={t("composer.sendLaterSubtitle", { chatTitle })}
        onPick={schedule}
      />
    </Animated.View>
  );
});

/** Gap between mention rows; same 2 px the old list gap gave them. */
function MentionSeparator() {
  return <View style={styles.mentionSeparator} />;
}

const styles = StyleSheet.create({
  /**
   * The bar sits on the thread's own plane: no lighter strip and no hairline
   * above it, because the chrome tokens describe no composer background
   * separate from the wall. The pill is the only lifted surface here.
   */
  root: {
    backgroundColor: colors.ground,
    paddingTop: 0,
    gap: 4,
  },
  localNote: { paddingHorizontal: 20, paddingTop: 7 },
  localTitle: { fontFamily: fonts.uiMedium },
  context: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingStart: 20,
    paddingEnd: 8,
    paddingTop: 8,
  },
  contextBody: {
    flex: 1,
    borderStartWidth: 2,
    borderStartColor: colors.signal,
    paddingStart: 8,
    gap: 1,
  },
  contextTitle: { fontFamily: fonts.uiMedium },
  stagedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  stagedScroll: { flexGrow: 0 },
  addTile: {
    width: 60,
    height: 60,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
    backgroundColor: colors.raised,
  },
  stagedThumb: { width: 60, height: 60 },
  stagedImage: {
    width: 60,
    height: 60,
    borderRadius: 12,
    backgroundColor: colors.raised,
  },
  stagedRemove: {
    position: "absolute",
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.scrim,
    alignItems: "center",
    justifyContent: "center",
  },
  onceChip: {
    position: "absolute",
    left: 4,
    bottom: 4,
    paddingHorizontal: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.scrim,
  },
  stagedChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 44,
    maxWidth: 260,
    paddingLeft: 6,
    paddingRight: 2,
    borderRadius: 12,
    backgroundColor: colors.raised,
  },
  stagedTile: {
    width: 32,
    height: 32,
    borderRadius: radius.control,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  stagedBody: { flex: 1, minWidth: 0, gap: 1 },
  upload: { paddingHorizontal: 20, gap: 4, paddingTop: 4 },
  recordingWrap: { paddingHorizontal: 12, paddingTop: 8, gap: 4 },
  recordingBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 6,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
  },
  recordingBarPaused: { backgroundColor: colors.surface },
  recordingTrash: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.danger,
  },
  recordingWaveWrap: {
    flex: 1,
    minWidth: 60,
    height: 34,
    justifyContent: "center",
  },
  recordingWave: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    overflow: "hidden",
  },
  recordingWaveBar: {
    flex: 1,
    minWidth: 1.5,
    maxWidth: 4,
    borderRadius: 2,
  },
  recordingIdleBar: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
  recordingIdleBarPaused: { backgroundColor: colors.muted, opacity: 0.4 },
  recordingPausedOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  recordingPausedChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  recordingPausedLabel: { fontFamily: fonts.uiMedium },
  recordingClock: {
    minWidth: 46,
    alignItems: "flex-end",
    gap: 0,
  },
  recordingElapsed: {
    fontFamily: fonts.uiMedium,
    fontVariant: ["tabular-nums"],
    lineHeight: 14,
  },
  recordingRemaining: {
    fontVariant: ["tabular-nums"],
    lineHeight: 12,
    opacity: 0.8,
  },
  recordingPauseButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
  },
  recordingPauseButtonActive: { backgroundColor: colors.accent },
  recordingSendButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
  },
  recordingSendDisabled: { backgroundColor: colors.raised },
  recordingHint: { paddingHorizontal: 14 },
  attachSheet: { gap: 14 },
  attachGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  attachTileWrap: { width: "22%", alignItems: "center", gap: 6 },
  attachTile: {
    width: 48,
    height: 48,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
  },
  attachTileLabel: { color: colors.moss, textAlign: "center" },
  mentions: {
    marginHorizontal: 12,
    marginTop: 6,
    marginBottom: 2,
    borderRadius: radius.control,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
    overflow: "hidden",
  },
  mentionList: { padding: MENTION_LIST_PADDING },
  mentionSeparator: { height: MENTION_ROW_GAP },
  mentionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 58,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radius.compact,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "transparent",
  },
  mentionRowActive: {
    backgroundColor: colors.highlight,
    borderColor: colors.ruleStrong,
  },
  mentionRowPressed: { backgroundColor: colors.wash },
  mentionAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  mentionAvatarAll: { backgroundColor: colors.accent },
  mentionAvatarText: {
    fontFamily: fonts.uiMedium,
    fontSize: 15,
    lineHeight: 19,
    color: colors.ground,
  },
  mentionText: { flex: 1, minWidth: 0, gap: 1 },
  mentionName: {
    fontFamily: fonts.uiSemibold,
    fontSize: 15,
    lineHeight: 20,
    color: colors.text,
  },
  mentionSecondary: {
    fontSize: 12,
    lineHeight: 16,
    color: colors.muted,
  },
  inputRow: {
    flexDirection: "row",
    // Anchored to the bottom: a growing field pushes the pill up and the round
    // action stays level with the pill's last line, never floating mid-bar.
    alignItems: "flex-end",
    gap: 8,
    paddingHorizontal: 8,
    paddingTop: 6,
  },
  inputPill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-end",
    minHeight: variant["composer.pillHeight"],
    // The mode's own capsule radius and input surface; no border (token).
    borderRadius:
      variant["composer.shape"] === "box" ? 12 : chromeTokens.composerRadius,
    backgroundColor: composerSurface,
    // Logical padding so RTL mirrors: the text keeps its air on the reading
    // edge and the glyphs stay flush against the pill's trailing edge.
    paddingStart: 12,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: variant["composer.pillHeight"],
    maxHeight: 120,
    paddingHorizontal: 0,
    paddingTop:
      (variant["composer.pillHeight"] - variant["composer.lineHeight"]) / 2,
    paddingBottom:
      (variant["composer.pillHeight"] - variant["composer.lineHeight"]) / 2,
    color: colors.text,
    fontFamily: fonts.ui,
    fontSize: 16,
    lineHeight: variant["composer.lineHeight"],
  },
  /**
   * Paperclip and camera inside the pill: a full touch target around a 20 pt
   * glyph. Siblings of the field, never overlays, so they cannot eat a tap
   * meant for the text.
   */
  pillGlyph: {
    width: variant["composer.actionSize"],
    height: variant["composer.actionSize"],
    alignItems: "center",
    justifyContent: "center",
  },
  /** Same diameter as the pill's single-line height, so the bar reads level. */
  action: {
    width: variant["composer.actionSize"],
    height: variant["composer.actionSize"],
    borderRadius: variant["composer.actionSize"] / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  /** One round slot; the mic and the send arrow crossfade inside it. */
  actionSlot: {
    width: variant["composer.actionSize"],
    height: variant["composer.actionSize"],
  },
  actionLayer: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  /** The active mode's accent, never a hard-coded network green. */
  actionLive: { backgroundColor: sendColor },
  actionIdle: { backgroundColor: colors.raised },
  onceRow: {
    alignItems: "center",
    minHeight: 40,
    paddingLeft: 16,
    paddingRight: 16,
  },
  error: { paddingHorizontal: 20, paddingBottom: 4 },
});
