/** Constant desktop Chrome UA used for Snapchat Web login and page contexts. */
export const DESKTOP_CHROME_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36";

export const SNAPCHAT_LOGIN_URL = "https://accounts.snapchat.com/v2/login";
export const SNAPCHAT_WEB_URL = "https://web.snapchat.com/";
export const SNAPCHAT_ACCOUNTS_ORIGIN = "https://accounts.snapchat.com";

export const SNAPCHAT_COOKIE_DOMAINS = [
  "accounts.snapchat.com",
  "web.snapchat.com",
  ".snapchat.com",
  "www.snapchat.com",
] as const;

export const SNAPCHAT_AUTH_COOKIE = "__Host-sc-a-auth-session";

export const MAX_COOKIE_COUNT = 200;
export const MAX_COOKIE_VALUE_CHARS = 4_096;
export const MAX_COOKIE_STATE_CHARS = 256 * 1024;
