//Co-created by ai DeepSeek V4.1 Flash 1017
import { IgApiClient } from "instagram-private-api";

/**
 * The private Instagram mobile API client. Kept behind a factory so tests can
 * drive the session and sign-in flows without a network or a real account.
 */
export type InstagramClient = IgApiClient;
export type InstagramClientFactory = () => InstagramClient;

export function defaultInstagramClientFactory(): InstagramClient {
  return new IgApiClient();
}
