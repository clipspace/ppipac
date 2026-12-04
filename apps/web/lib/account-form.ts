import type {
  AccountStatus,
  BridgeAccount,
  CredentialField,
  SourceDefinition,
} from "@/lib/beta";
import { isMockAccount } from "@/lib/beta";

export type AccountFormErrors = Record<string, string>;

export interface AccountFormResult {
  ok: boolean;
  displayName: string;
  credentials: Record<string, string>;
  errors: AccountFormErrors;
}

export function initialCredentialValues(
  definition: SourceDefinition,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of definition.credentials) values[field.name] = "";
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
): AccountFormResult {
  const errors: AccountFormErrors = {};
  const credentials: Record<string, string> = {};

  for (const field of definition.credentials) {
    const raw = values[field.name] ?? "";
    const problem = fieldError(field, raw);
    if (problem) {
      errors[field.name] = problem;
      continue;
    }
    credentials[field.name] = raw.trim();
  }

  const name = displayName.trim() || definition.label;
  if (name.length > 80) {
    errors.display_name = "Keep the name under 80 characters.";
  }

  return {
    ok: Object.keys(errors).length === 0,
    displayName: name,
    credentials,
    errors,
  };
}

export function accountStatusLabel(status: AccountStatus): string {
  switch (status) {
    case "connected":
      return "Connected";
    case "connecting":
      return "Connecting";
    case "disconnected":
      return "Not connected";
    case "error":
      return "Connection error";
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
