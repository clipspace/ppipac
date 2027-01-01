import type { WhatsAppStatus } from "@ppipac/contracts";

import {
  translate,
  type Locale,
  type TranslationKey,
} from "@/lib/i18n/locales";
import {
  linkedDeviceLabel,
  pairingCodeFromState,
  pairingFailureCopy,
  pairingPhaseAt,
  pairingView,
  whatsappStatusKey,
  whatsappUiState,
  type WhatsAppPairingCode,
  type WhatsAppPairingFailureCopy,
  type WhatsAppPairingPhase,
  type WhatsAppPairingState,
  type WhatsAppPairingView,
} from "@/lib/whatsapp-status";

export type WhatsAppPairingScreen =
  | "unavailable"
  | "connected"
  | "reconnecting"
  | "failure"
  | "code"
  | "expired"
  | "requesting"
  | "waiting"
  | "stopped"
  | "qr"
  | "qrExpired"
  | "phone";

export interface WhatsAppPairingQrLike {
  qr: string;
  expires_at: string;
}

export interface PairingScreenInput {
  status: WhatsAppStatus | null;
  pairingState: WhatsAppPairingState | null;
  pairingCode: WhatsAppPairingCode | null;
  now: number;
  locale?: Locale;
  starting?: boolean;
  refreshing?: boolean;
  unavailable?: boolean;
  showQr?: boolean;
  qr?: WhatsAppPairingQrLike | null;
  editNumber?: boolean;
  stopped?: boolean;
}

export interface PairingScreenModel {
  phase: WhatsAppPairingPhase;
  screen: WhatsAppPairingScreen;
  codeView: WhatsAppPairingView | null;
  failure: WhatsAppPairingFailureCopy | null;
  statementKey: TranslationKey;
  statusKey: TranslationKey;
  refreshLabelKey: TranslationKey;
  codeExpired: boolean;
  waitingForApproval: boolean;
  showGetNewCode: boolean;
  showStop: boolean;
  showQrAction: boolean;
  canCopyCode: boolean;
  deviceName: string;
  phoneNumber: string | null;
  secondsLeft: number;
  progressPercent: number;
  qrExpired: boolean;
  qrSeconds: number;
}

/** The bridge's pairing code lifetime; used only for the visual progress bar. */
export const PAIRING_CODE_TTL_SECONDS = 60;

export function pairingProgressPercent(
  secondsLeft: number,
  totalSeconds: number = PAIRING_CODE_TTL_SECONDS,
): number {
  const total = Math.max(1, totalSeconds);
  const clamped = Math.max(0, Math.min(total, secondsLeft));
  return Math.round((clamped / total) * 100);
}

function qrSecondsLeft(
  qr: WhatsAppPairingQrLike | null | undefined,
  now: number,
): number {
  if (!qr) return 0;
  const target = Date.parse(qr.expires_at);
  if (!Number.isFinite(target)) return 0;
  return Math.max(0, Math.ceil((target - now) / 1_000));
}

function failureFromState(
  state: WhatsAppPairingState | null,
  locale: Locale,
): WhatsAppPairingFailureCopy | null {
  if (!state || state.phase !== "error") return null;
  const synthetic = {
    state: "error",
    connected: false,
    phone_number: state.phoneNumber,
    last_error: state.error,
    last_error_code: state.errorCode,
    updated_at: state.updatedAt ?? new Date(0).toISOString(),
  } as WhatsAppStatus;
  return pairingFailureCopy(synthetic, locale);
}

/**
 * Single source of truth for what the WhatsApp panel shows. Kept pure so the
 * timer, expiry, recovery and error transitions are directly testable.
 */
export function pairingScreenModel(input: PairingScreenInput): PairingScreenModel {
  const locale = input.locale ?? "en";
  const status = input.status;
  const ui = whatsappUiState(status);
  const connected = ui === "connected";
  const reconnecting = ui === "reconnecting";
  const now = input.now;

  const effectiveCode = input.pairingCode ?? pairingCodeFromState(input.pairingState);
  const codeView = pairingView(effectiveCode, now);
  const statePhase = pairingPhaseAt(input.pairingState, now);
  const codeExpired = Boolean(codeView?.expired);

  let failure = pairingFailureCopy(status, locale);
  if (!failure) failure = failureFromState(input.pairingState, locale);
  const failureExpired = failure?.kind === "expired";

  const qrSeconds = qrSecondsLeft(input.qr, now);
  const qrExpired = Boolean(input.qr) && qrSeconds === 0;

  let phase: WhatsAppPairingPhase;
  if (connected) phase = "linked";
  else if (input.stopped || statePhase === "stopped") phase = "stopped";
  else if (input.starting) phase = "requesting";
  else if (codeView && !codeExpired) phase = "waiting";
  else if (codeExpired || statePhase === "expired") phase = "expired";
  else if (failure || statePhase === "error" || input.pairingState?.phase === "error") {
    phase = failure?.kind === "expired" || input.pairingState?.phase === "expired"
      ? "expired"
      : "error";
  } else if (ui === "pairing" && statePhase === "idle") {
    phase = "requesting";
  } else if (statePhase === "requesting") phase = "requesting";
  else if (statePhase === "waiting") phase = "waiting";
  else if (statePhase === "linked") phase = "linked";
  else if (input.refreshing) phase = "requesting";
  else phase = "idle";

  let screen: WhatsAppPairingScreen;
  if (input.unavailable) screen = "unavailable";
  else if (connected) screen = "connected";
  else if (reconnecting) screen = "reconnecting";
  else if (input.showQr) screen = qrExpired ? "qrExpired" : "qr";
  else if (input.starting && !codeView) screen = "requesting";
  else if (codeView && !codeExpired) screen = "code";
  else if (failureExpired || phase === "expired" || codeExpired) screen = "expired";
  else if (failure) screen = "failure";
  else if (phase === "stopped" && !input.editNumber) screen = "stopped";
  else if (phase === "requesting" || input.starting || input.refreshing) {
    screen = "requesting";
  } else if (phase === "waiting") screen = "waiting";
  else if (phase === "error") screen = "failure";
  else screen = "phone";

  const statementKey: TranslationKey = (() => {
    switch (screen) {
      case "connected":
        return "connect.connected";
      case "reconnecting":
        return "chat.whatsappReconnecting";
      case "code":
        return "connect.waitingForApproval";
      case "expired":
      case "qrExpired":
        return "connect.codeExpiredTitle";
      case "requesting":
        return "connect.requestingCode";
      case "waiting":
        return "connect.waitingForApproval";
      case "stopped":
        return "connect.pairingStoppedTitle";
      case "qr":
        return "connect.scanFromPhone";
      case "failure":
        return "common.tryAgain";
      case "unavailable":
        return "connect.errors.unavailable";
      default:
        return "connect.linkDevice";
    }
  })();

  const refreshLabelKey: TranslationKey =
    screen === "code" ? "connect.refreshCode" : "connect.getNewCode";

  const activeAttempt =
    screen === "code" ||
    screen === "requesting" ||
    screen === "waiting" ||
    screen === "qr" ||
    screen === "qrExpired";

  const showGetNewCode =
    screen === "code" ||
    screen === "expired" ||
    screen === "stopped" ||
    screen === "failure" ||
    screen === "waiting" ||
    screen === "qrExpired" ||
    screen === "qr";

  const phoneNumber =
    codeView?.phoneNumber ??
    input.pairingState?.phoneNumber ??
    status?.phone_number ??
    null;

  return {
    phase,
    screen,
    codeView,
    failure,
    statementKey,
    statusKey: whatsappStatusKey(status),
    refreshLabelKey,
    codeExpired,
    waitingForApproval: screen === "code" || screen === "waiting",
    showGetNewCode,
    showStop: activeAttempt,
    showQrAction: screen === "phone" || screen === "expired" || screen === "stopped" || screen === "failure",
    canCopyCode: screen === "code" && codeView !== null && !codeView.expired,
    deviceName: linkedDeviceLabel(status, input.pairingState),
    phoneNumber,
    secondsLeft: codeView?.secondsLeft ?? 0,
    progressPercent: pairingProgressPercent(codeView?.secondsLeft ?? 0),
    qrExpired,
    qrSeconds,
  };
}

/** Localized phase label used for accessible live announcements. */
export function pairingPhaseAnnouncement(
  model: Pick<PairingScreenModel, "screen" | "statementKey">,
  locale: Locale = "en",
): string {
  return translate(locale, model.statementKey);
}

/**
 * The phone number to use for an explicit new-code request after a reload:
 * code view first, then stored pairing state, then the linked/known status,
 * then the typed input.
 */
export function pairingPhoneForRefresh(input: {
  codeView?: WhatsAppPairingView | null;
  pairingState?: WhatsAppPairingState | null;
  status?: WhatsAppStatus | null;
  lastPhone?: string | null;
  resolved?: string;
}): string {
  const candidates = [
    input.codeView?.phoneNumber,
    input.pairingState?.phoneNumber,
    input.status?.phone_number,
    input.lastPhone,
    input.resolved,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const digits = candidate.replace(/\D/g, "");
    if (digits.length >= 8 && digits.length <= 15) return digits;
  }
  return "";
}
