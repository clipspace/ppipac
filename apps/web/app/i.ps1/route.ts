import { INSTALLER_PS1_PATH, installerResponse } from "@/lib/install";

/**
 * `GET /i.ps1` — the one-line Windows PowerShell install command.
 *
 *     irm https://<host>/i.ps1 | iex
 *
 * A Route Handler, not a page, so the response is a bare 302 and never gets
 * wrapped in HTML. `/downloads/i.ps1` is served by the Rust server.
 */
export function GET(): Response {
  return installerResponse(INSTALLER_PS1_PATH);
}
