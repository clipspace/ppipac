//Co-created by ai DeepSeek V4.1 Flash 1017

export interface TranslationIssueInput {
  locale: string;
  key: string;
  current: string;
  /** When omitted the issue starts from the current text. */
  suggested?: string;
  app?: "web" | "mobile" | string;
  version?: string;
}

export const TRANSLATION_REPO_URL = "https://github.com/clipspace/ppipac";
export const TRANSLATION_ISSUE_URL = `${TRANSLATION_REPO_URL}/issues/new`;

/**
 * Builds a prefilled GitHub new-issue URL. It is a plain link: nothing is sent
 * anywhere until the person submits the issue on GitHub. No telemetry, no
 * network request from the app.
 */
export function buildTranslationIssueUrl(input: TranslationIssueInput): string {
  const locale = input.locale.trim() || "en";
  const key = input.key.trim();
  const current = input.current;
  const suggested = input.suggested?.trim();
  const app = (input.app ?? "web").trim();
  const version = input.version?.trim();

  const title = `i18n: ${locale} "${key}"`;
  const body = [
    "### Translation feedback",
    "",
    `- **Locale:** \`${locale}\``,
    `- **Key:** \`${key}\``,
    `- **App:** ${app}${version ? ` ${version}` : ""}`,
    "",
    "**Current text**",
    "",
    "```text",
    current || "(empty)",
    "```",
    "",
    "**Suggested translation**",
    "",
    "```text",
    suggested || current || "(write your suggestion here)",
    "```",
    "",
    "_No telemetry: this link only opens GitHub. Nothing is sent until you submit the issue._",
  ].join("\n");

  const params = new URLSearchParams({ title, body });
  return `${TRANSLATION_ISSUE_URL}?${params.toString()}`;
}
