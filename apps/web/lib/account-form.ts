import type {
  AccountStatus,
  BridgeAccount,
  CredentialField,
  SignInMode,
  SourceDefinition,
  SourceId,
} from "@/lib/beta";
import { isMockAccount } from "@/lib/beta";

export type AccountFormErrors = Record<string, string>;

export interface AccountFormResult {
  ok: boolean;
  displayName: string;
  credentials: Record<string, string>;
  errors: AccountFormErrors;
}

/** The shared `mode` field is rendered as a selector, not a text input. */
export const MODE_FIELD_NAME = "mode";

/**
 * Sources whose `user` mode is an unofficial self-bot/session. The UI asks for
 * an explicit acknowledgement before sending these credentials. Discord is not
 * on this list any more: it signs in with a QR code, a login code, or its own
 * password endpoint, so there is no pasted-token-only path to warn about.
 */
const UNOFFICIAL_USER_SOURCES: ReadonlySet<SourceId> = new Set<SourceId>([
  "slack",
  "instagram",
]);

/**
 * Sources whose `user` mode completes with a code/password conversation:
 * Telegram (login code + 2FA), Instagram (password + 2FA/challenge), Discord
 * (password first, then a 6-digit 2FA code when it asks for one), Slack and
 * Snapchat (browser sign-ins; web pastes the resulting cookies).
 */
export const INTERACTIVE_LOGIN_SOURCES: ReadonlySet<SourceId> = new Set<SourceId>([
  "telegram",
  "instagram",
  "discord",
  "slack",
  "snapchat",
]);

export function supportsInteractiveLogin(id: SourceId): boolean {
  return INTERACTIVE_LOGIN_SOURCES.has(id);
}

/**
 * Sources whose interactive login opens the platform's website and finishes
 * by verifying cookies pasted from that browser session. The web client cannot
 * read another origin's cookies, so it shows the login URL and a paste field;
 * mobile harvests them in its in-app WebView and desktop opens the system
 * browser.
 */
export const BROWSER_LOGIN_SOURCES: ReadonlySet<SourceId> = new Set<SourceId>([
  "snapchat",
]);

export function supportsBrowserLogin(id: SourceId): boolean {
  return BROWSER_LOGIN_SOURCES.has(id);
}

/**
 * Sources that can link an account by showing a QR code that the platform's
 * own mobile app scans. Discord is the first one; it signs in without a token
 * and without any pasted credentials.
 */
export const QR_LOGIN_SOURCES: ReadonlySet<SourceId> = new Set<SourceId>([
  "discord",
]);

export function supportsQrLogin(id: SourceId): boolean {
  return QR_LOGIN_SOURCES.has(id);
}

/**
 * True when the form should offer a mode selector: the source has user-mode
 * fields and at least one field that applies to a bot. Discord is user-only now,
 * so its form opens straight in `user` mode without the selector.
 */
export function showsModeSelector(definition: SourceDefinition): boolean {
  const botFields = fieldsForMode(definition, "bot");
  return supportsUserMode(definition) && botFields.length > 0;
}

/** The mode the connect form opens in. */
export function defaultSignInMode(definition: SourceDefinition): SignInMode {
  if (supportsUserMode(definition) && !showsModeSelector(definition)) {
    return "user";
  }
  return supportsQrLogin(definition.id) ? "user" : "bot";
}

/** True when the source advertises at least one user-mode credential field. */
export function supportsUserMode(definition: SourceDefinition): boolean {
  return definition.credentials.some((field) => field.when === "user");
}

/**
 * Credential fields for one sign-in mode. Fields without `when` apply to both
 * modes. The synthetic `mode` field is never rendered: the selector owns it and
 * the value is added to the credentials payload.
 */
export function fieldsForMode(
  definition: SourceDefinition,
  mode: SignInMode,
): CredentialField[] {
  return definition.credentials.filter(
    (field) =>
      field.name !== MODE_FIELD_NAME &&
      (field.when === null || field.when === undefined || field.when === mode),
  );
}

export function requiresRiskAcknowledgement(
  definition: SourceDefinition,
  mode: SignInMode,
): boolean {
  return mode === "user" && UNOFFICIAL_USER_SOURCES.has(definition.id);
}

export function initialCredentialValues(
  definition: SourceDefinition,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of definition.credentials) {
    if (field.name === MODE_FIELD_NAME) continue;
    values[field.name] = "";
  }
  return values;
}

export function credentialFieldId(source: string, fieldName: string): string {
  return `credential-${source}-${fieldName.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

function fieldError(field: CredentialField, raw: string): string | null {
  const value = raw.trim();
  if (field.required && !value) return `${field.label} is required.`;
  if (!value) return null;

  if (field.type === "url") {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return "Use an http:// or https:// address.";
      }
    } catch {
      return "Enter a full URL, including https://.";
    }
  }

  if (field.type === "number" && !/^\d+$/.test(value)) {
    return "Use digits only.";
  }

  if (field.type === "select" && field.options) {
    const allowed = field.options.some((option) => option.value === value);
    if (!allowed) return "Choose one of the listed values.";
  }

  return null;
}

export function validateAccountForm(
  definition: SourceDefinition,
  displayName: string,
  values: Record<string, string>,
  mode: SignInMode = "bot",
): AccountFormResult {
  const errors: AccountFormErrors = {};
  const credentials: Record<string, string> = {};

  for (const field of fieldsForMode(definition, mode)) {
    const raw = values[field.name] ?? "";
    const problem = fieldError(field, raw);
    if (problem) {
      errors[field.name] = problem;
      continue;
    }
    credentials[field.name] = raw.trim();
  }

  // Credentials are mode-tagged so the server knows which field set this is.
  credentials.mode = mode;

  const { name, error } = validateAccountDisplayName(definition, displayName);
  if (error) errors.display_name = error;

  return {
    ok: Object.keys(errors).length === 0,
    displayName: name,
    credentials,
    errors,
  };
}

/** Validate the local label alone; the QR flow sends no typed credentials. */
export function validateAccountDisplayName(
  definition: SourceDefinition,
  displayName: string,
): { name: string; error: string | null } {
  const name = displayName.trim() || definition.label;
  if (name.length > 80) {
    return { name, error: "Keep the name under 80 characters." };
  }
  return { name, error: null };
}

/**
 * Credentials for `POST /login/qr`: a user-mode account with nothing typed yet.
 * The QR code itself arrives from the server and is never sent back by us.
 */
export function qrLoginCredentials(): Record<string, string> {
  return { mode: "user" };
}

export function accountStatusLabel(status: AccountStatus): string {
  switch (status) {
    case "connected":
      return "Connected";
    case "connecting":
      return "Connecting";
    case "reconnecting":
      return "Reconnecting…";
    case "disconnected":
      return "Disconnected";
    case "error":
      return "Error";
  }
}

export function accountStatusDetail(
  account: BridgeAccount | null,
): string {
  if (!account) return "No bridge account is attached to this conversation.";
  if (account.last_error) return account.last_error;
  switch (account.status) {
    case "connected":
      return "The bridge is running and messages sync while the vault is unlocked.";
    case "connecting":
      return "The bridge is starting. Messages will sync when it reports connected.";
    case "reconnecting":
      return "The bridge is reconnecting. Messages will sync again when the link is back.";
    case "disconnected":
      return "The bridge is stopped. Start it to reconnect.";
    case "error":
      return "The bridge reported an error. Check the credentials, then start it again.";
  }
}

export function accountModeLabel(account: BridgeAccount | null): string | null {
  if (!account) return null;
  return isMockAccount(account) ? "Mock bridge" : null;
}

export function accountSecondaryLabel(account: BridgeAccount): string {
  const remote = account.remote_account_id?.trim();
  if (remote) return remote;
  return account.display_name;
}

export function accountNeedsStart(account: BridgeAccount): boolean {
  return account.status === "disconnected" || account.status === "error";
}
