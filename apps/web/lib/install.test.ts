import { describe, expect, it } from "vitest";

import { GET } from "@/app/i/route";
import { GET as GET_SH } from "@/app/i.sh/route";
import { GET as GET_PS1 } from "@/app/i.ps1/route";
import {
  INSTALLER_CACHE_CONTROL,
  INSTALLER_PATH,
  INSTALLER_PS1_PATH,
} from "@/lib/install";

/**
 * `/i` is what `curl -fsSL https://<host>/i | sh` hits. It must answer with a
 * plain 302 to the installer the Rust server serves — no HTML, no page render.
 * The vitest config only collects `lib/**`, so the route modules are imported
 * here instead of living next to them.
 */
describe("GET /i", () => {
  it("redirects to the installer script", () => {
    const response = GET();

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(INSTALLER_PATH);
    expect(INSTALLER_PATH).toBe("/downloads/i.sh");
  });

  it("is cacheable for five minutes", () => {
    const response = GET();

    expect(response.headers.get("cache-control")).toBe(
      INSTALLER_CACHE_CONTROL,
    );
    expect(INSTALLER_CACHE_CONTROL).toBe("public, max-age=300");
  });

  it("has no body, so nothing can be mistaken for HTML", async () => {
    const response = GET();

    expect(response.headers.get("content-type")).toBeNull();
    expect(await response.text()).toBe("");
  });
});

describe("GET /i.sh", () => {
  it("behaves exactly like /i", () => {
    const response = GET_SH();

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/downloads/i.sh");
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
  });
});

describe("GET /i.ps1", () => {
  it("redirects to the PowerShell installer", () => {
    const response = GET_PS1();

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(INSTALLER_PS1_PATH);
    expect(INSTALLER_PS1_PATH).toBe("/downloads/i.ps1");
    expect(response.headers.get("cache-control")).toBe(
      INSTALLER_CACHE_CONTROL,
    );
    expect(response.headers.get("content-type")).toBeNull();
  });
});
