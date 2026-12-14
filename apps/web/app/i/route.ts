import { installerResponse } from "@/lib/install";

/**
 * `GET /i` — the one-line desktop install command.
 *
 *     curl -fsSL https://<host>/i | sh
 *
 * A Route Handler, not a page, so the response is a bare 302 and never gets
 * wrapped in HTML. `/downloads/i.sh` is served by the Rust server.
 */
export function GET(): Response {
  return installerResponse();
}
