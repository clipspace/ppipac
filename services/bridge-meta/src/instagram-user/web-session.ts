//Co-created by ai SubQ Savant 1.4 Free
import { BadRequestError } from "../errors.js";

/**
 * Cookies from an Instagram sign-in in a browser. They are as sensitive as a
 * password: the bridge turns them into the serialized private-API state and
 * never logs or returns them.
 */
export interface WebSessionCookies {
  sessionid: string;
  ds_user_id: string;
  csrftoken: string;
  mid: string | null;
  ig_did: string | null;
  rur: string | null;
}

const REQUIRED = ["sessionid", "ds_user_id", "csrftoken"] as const;
const OPTIONAL = ["mid", "ig_did", "rur"] as const;

/** True when the credentials blob carries a `web_session` object at all. */
export function hasWebSession(record: Record<string, unknown>): boolean {
  return record["web_session"] !== undefined && record["web_session"] !== null;
}

/**
 * The IGT:2 bearer header the private API accepts for a browser session.
 * Without it Instagram answers as a logged-out client with its HTML page.
 */
export function webSessionAuthorization(
  cookies: Pick<WebSessionCookies, "ds_user_id" | "sessionid">,
): string {
  const payload = JSON.stringify({
    ds_user_id: cookies.ds_user_id,
    sessionid: cookies.sessionid,
    // Instagram's browser stores this flag in its IGT:2 token; without it the
    // private API can ignore the header and answer like a logged-out client.
    should_use_header_over_cookies: true,
  });
  return `Bearer IGT:2:${Buffer.from(payload, "utf8").toString("base64")}`;
}

/**
 * Validate and normalise `web_session`. Unknown cookies are ignored: a real
 * browser session carries many more, and only these matter to the private API.
 */
export function readWebSession(
  record: Record<string, unknown>,
): WebSessionCookies {
  const raw = record["web_session"];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new BadRequestError(
      "web_session must be an object of Instagram cookies",
    );
  }
  const cookies = raw as Record<string, unknown>;
  const known = new Set<string>([...REQUIRED, ...OPTIONAL]);
  const values = new Map<string, string>();
  for (const [name, value] of Object.entries(cookies)) {
    if (!known.has(name) || value === undefined || value === null) continue;
    if (typeof value !== "string") {
      throw new BadRequestError(`web_session.${name} must be a string`);
    }
    const trimmed = value.trim();
    if (trimmed === "") continue;
    // A cookie value cannot carry these; rejecting them also stops a value
    // from injecting extra cookies into the jar.
    if (/[;\r\n]/.test(trimmed)) {
      throw new BadRequestError(`web_session.${name} is not a valid cookie`);
    }
    values.set(name, trimmed);
  }
  for (const name of REQUIRED) {
    if (!values.has(name)) {
      throw new BadRequestError(`web_session.${name} is required`);
    }
  }
  const sessionid = values.get("sessionid");
  const dsUserId = values.get("ds_user_id");
  const csrftoken = values.get("csrftoken");
  if (sessionid === undefined || dsUserId === undefined || csrftoken === undefined) {
    throw new BadRequestError(
      "web_session needs sessionid, ds_user_id and csrftoken",
    );
  }
  return {
    sessionid,
    ds_user_id: dsUserId,
    csrftoken,
    mid: values.get("mid") ?? null,
    ig_did: values.get("ig_did") ?? null,
    rur: values.get("rur") ?? null,
  };
}
