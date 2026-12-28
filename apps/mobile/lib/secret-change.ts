import type { TranslationKey } from "./i18n";

export type SecretKind = "password" | "pin";

/** Server minimum for passwords; vault PIN minimum shared with registration. */
export const SECRET_MIN: Record<SecretKind, number> = { password: 8, pin: 6 };

/** Why the form cannot be sent yet, or null when it can. */
export function secretFormError(
  kind: SecretKind,
  next: string,
  repeat: string,
): Extract<TranslationKey, "secret.tooShort" | "secret.mismatch"> | null {
  if (next.length < SECRET_MIN[kind]) return "secret.tooShort";
  return next === repeat ? null : "secret.mismatch";
}

/** True when the failure means the *current* secret was mistyped. */
export function isWrongCurrentSecret(cause: unknown): boolean {
  const code = (cause as { code?: unknown } | null)?.code;
  return code === "wrong_password" || code === "wrong_pin";
}
