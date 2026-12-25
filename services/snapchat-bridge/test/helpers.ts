import type { SnapchatBridgeConfig } from "../src/config.js";
import { loadConfig } from "../src/config.js";
import type { LoggerLike } from "../src/events.js";
import type { MediaClient, FetchedMedia, UploadMediaInput } from "../src/media.js";
import type { MediaRef } from "../src/types.js";
import type {
  BrowserDriver,
  BrowserLaunchOptions,
  SnapBrowserLike,
  SnapContextLike,
  SnapContextOptions,
  SnapNavigationOptions,
  SnapPageLike,
} from "../src/snapchat/browser.js";
import type { PlaywrightCookieParam } from "../src/cookies.js";

export const TOKEN = "test-snapchat-token";
export const ACCOUNT_ID = "5f1c0000-0000-4000-8000-000000000010";
export const SECOND_ACCOUNT_ID = "5f1c0000-0000-4000-8000-000000000011";
export const USER_ID = "5f1c0000-0000-4000-8000-000000000001";

export function testConfig(
  overrides: Partial<SnapchatBridgeConfig> = {},
): SnapchatBridgeConfig {
  const base = loadConfig({
    ...process.env,
    BRIDGE_TOKEN_SNAPCHAT: TOKEN,
    LOG_LEVEL: "silent",
    BRIDGE_ALLOW_LOOPBACK_SERVER_URLS: "true",
  } as NodeJS.ProcessEnv);
  return {
    ...base,
    snapchatPollIntervalMs: 250,
    snapchatSendMinIntervalMs: 0,
    snapchatStartTimeoutMs: 2_000,
    snapchatHelperTimeoutMs: 2_000,
    snapchatNavigationTimeoutMs: 2_000,
    snapchatLaunchTimeoutMs: 2_000,
    snapchatSentReceiptDelayMs: 5,
    snapchatSendCorrelationTimeoutMs: 50,
    snapchatMediaUploadRetryDelayMs: 5,
    eventRetryAttempts: 0,
    eventRequestTimeoutMs: 200,
    allowedOrigins: ["http://127.0.0.1:9"],
    ...overrides,
  };
}

export function testLogger(): LoggerLike & { entries: Array<{ level: string; obj: Record<string, unknown>; message: string | undefined }> } {
  const entries: Array<{ level: string; obj: Record<string, unknown>; message: string | undefined }> = [];
  return {
    entries,
    debug(obj, message) {
      entries.push({ level: "debug", obj, message });
    },
    info(obj, message) {
      entries.push({ level: "info", obj, message });
    },
    warn(obj, message) {
      entries.push({ level: "warn", obj, message });
    },
    error(obj, message) {
      entries.push({ level: "error", obj, message });
    },
  };
}

export function sampleCredentials(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    cookies: [
      {
        name: "__Host-sc-a-auth-session",
        value: "session-cookie-value",
        domain: ".snapchat.com",
        path: "/",
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
      },
      {
        name: "sc-a-nonce",
        value: "nonce-value",
        domain: ".snapchat.com",
        path: "/",
        httpOnly: false,
        secure: true,
        sameSite: "None",
      },
    ],
    user_agent:
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36",
    ...overrides,
  };
}

export class FakePage implements SnapPageLike {
  urlValue = "https://web.snapchat.com/";
  readonly scripts: Array<{ script: string; arg: unknown }> = [];
  closed = false;
  gotoFailure: unknown = null;
  handler: (script: string, arg: unknown, page: FakePage) => unknown = () => ({
    ok: true,
  });

  gotoImpl: ((url: string, options?: SnapNavigationOptions) => Promise<unknown>) | null = null;

  async goto(url: string, options?: SnapNavigationOptions): Promise<unknown> {
    if (this.gotoFailure !== null) throw this.gotoFailure;
    if (this.gotoImpl !== null) return this.gotoImpl(url, options);
    return { status: 200, url };
  }

  async evaluate<T = unknown>(script: string, arg?: unknown): Promise<T> {
    this.scripts.push({ script, arg });
    return (await this.handler(script, arg, this)) as T;
  }

  url(): string {
    return this.urlValue;
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

export class FakeContext implements SnapContextLike {
  readonly addedCookies: PlaywrightCookieParam[] = [];
  readonly pages: FakePage[] = [];
  closed = false;
  cookiesValue: unknown[] = [];
  onNewPage: ((page: FakePage, index: number) => void) | null = null;

  constructor(private readonly driver: FakeBrowserDriver) {}

  async addCookies(cookies: PlaywrightCookieParam[]): Promise<void> {
    this.addedCookies.push(...cookies);
  }

  async newPage(): Promise<SnapPageLike> {
    const page = new FakePage();
    const index = this.pages.length;
    this.pages.push(page);
    if (this.driver.pageHandler !== null) page.handler = this.driver.pageHandler;
    if (this.driver.pageUrl !== "") page.urlValue = this.driver.pageUrl;
    this.onNewPage?.(page, index);
    return page;
  }

  async cookies(): Promise<unknown> {
    if (this.cookiesValue.length > 0) return this.cookiesValue;
    return this.addedCookies;
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

export class FakeBrowser implements SnapBrowserLike {
  readonly contexts: FakeContext[] = [];
  closed = false;

  constructor(private readonly driver: FakeBrowserDriver) {}

  async newContext(options: SnapContextOptions): Promise<SnapContextLike> {
    const context = new FakeContext(this.driver);
    context.cookiesValue = [];
    this.driver.lastContextOptions = options;
    this.contexts.push(context);
    return context;
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

export class FakeBrowserDriver implements BrowserDriver {
  launchCount = 0;
  readonly browsers: FakeBrowser[] = [];
  launchFailure: unknown = null;
  pageHandler: ((script: string, arg: unknown, page: FakePage) => unknown) | null = null;
  pageUrl = "";
  lastContextOptions: SnapContextOptions | null = null;
  readonly launchOptions: BrowserLaunchOptions[] = [];

  async launch(options?: BrowserLaunchOptions): Promise<SnapBrowserLike> {
    this.launchCount += 1;
    if (options !== undefined) this.launchOptions.push(options);
    if (this.launchFailure !== null) throw this.launchFailure;
    const browser = new FakeBrowser(this);
    this.browsers.push(browser);
    return browser;
  }

  get lastPage(): FakePage | null {
    const browser = this.browsers[this.browsers.length - 1];
    const context = browser?.contexts[browser.contexts.length - 1];
    return context?.pages[context.pages.length - 1] ?? null;
  }

  get lastContext(): FakeContext | null {
    const browser = this.browsers[this.browsers.length - 1];
    return browser?.contexts[browser.contexts.length - 1] ?? null;
  }
}

export function defaultIdentity(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ok: true,
    reason: "ok",
    authenticated: true,
    userId: "11111111-1111-4111-8111-111111111111",
    displayName: "Snap Tester",
    username: "snaptester",
    helperStatus: { ok: true, missing: [] },
    ...overrides,
  };
}

export function defaultSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ok: true,
    userId: "11111111-1111-4111-8111-111111111111",
    conversations: [],
    ...overrides,
  };
}

/** Route page scripts by stable markers so session tests exercise real scripts. */
export function routePageScripts(
  driver: FakeBrowserDriver,
  handlers: {
    identity?: (arg: unknown) => unknown;
    snapshot?: (arg: unknown) => unknown;
    decrypt?: (arg: unknown) => unknown;
    sendText?: (arg: unknown) => unknown;
    sendMedia?: (arg: unknown) => unknown;
  },
): void {
  driver.pageHandler = (script, arg) => {
    if (script.includes("helperStatus")) {
      return handlers.identity?.(arg) ?? defaultIdentity();
    }
    if (script.includes("lastAt: 0") || script.includes("conversations.slice(0, 250)")) {
      return handlers.snapshot?.(arg) ?? defaultSnapshot();
    }
    if (script.includes("mediaBase64: btoa(binary)")) {
      return handlers.decrypt?.(arg) ?? { ok: false, reason: "payload_less" };
    }
    if (script.includes("sendTextMessage") && script.includes("messageId")) {
      return handlers.sendText?.(arg) ?? { ok: true, messageId: "12345" };
    }
    if (script.includes("sendMediaMessage")) {
      return handlers.sendMedia?.(arg) ?? { ok: true, messageId: "media-123" };
    }
    return { ok: false, reason: "unknown_script" };
  };
}

export class FakeMediaClient implements MediaClient {
  uploads: Array<{ baseUrl: string; accountId: string; input: UploadMediaInput }> = [];
  fetchResult: FetchedMedia = {
    buffer: Buffer.from("image-bytes"),
    contentType: "image/png",
  };
  fetchError: unknown = null;
  uploadError: unknown = null;
  uploadFailures: unknown[] = [];
  uploadAttempts = 0;
  uploadKindOverride: MediaRef["kind"] | null = null;

  async fetchMedia(_baseUrl: string, _accountId: string, _mediaId: string): Promise<FetchedMedia> {
    if (this.fetchError !== null) throw this.fetchError;
    return this.fetchResult;
  }

  async uploadMedia(
    baseUrl: string,
    accountId: string,
    input: UploadMediaInput,
  ): Promise<MediaRef> {
    this.uploadAttempts += 1;
    if (this.uploadFailures.length > 0) {
      throw this.uploadFailures.shift();
    }
    if (this.uploadError !== null) throw this.uploadError;
    this.uploads.push({ baseUrl, accountId, input });
    return {
      id: "server-media-id",
      kind: this.uploadKindOverride ?? input.kind,
      mime_type: input.mimeType,
      file_name: input.fileName,
      size_bytes: input.buffer.byteLength,
      width: null,
      height: null,
      duration_ms: null,
      thumbnail_available: false,
    };
  }
}

export async function waitFor(
  predicate: () => boolean,
  timeoutMs = 2_000,
  intervalMs = 10,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error("timed out waiting for condition");
}

export async function startEventCollector(): Promise<{
  url: string;
  events: unknown[];
  headers: Array<Record<string, unknown>>;
  close(): Promise<void>;
}> {
  const { createServer } = await import("node:http");
  const events: unknown[] = [];
  const headers: Array<Record<string, unknown>> = [];
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      headers.push(request.headers);
      try {
        events.push(JSON.parse(body));
      } catch {
        // ignore malformed bodies
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/internal/bridge/events`,
    events,
    headers,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
