import type {
  SnapBrowserLike,
  SnapContextLike,
  SnapContextOptions,
  SnapNavigationOptions,
  SnapPageLike,
  BrowserDriver,
  BrowserLaunchOptions,
} from "./browser.js";
import type { PlaywrightCookieParam } from "../cookies.js";

const DEFAULT_ARGS = [
  "--no-sandbox",
  "--disable-dev-shm-usage",
  // Keep timers and the WASM messaging worker alive while the page is in a
  // background/headless tab.
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  arg: string,
  body: string,
) => (arg: unknown) => Promise<unknown>;

class PlaywrightPage implements SnapPageLike {
  constructor(private readonly page: {
    goto(url: string, options?: unknown): Promise<unknown>;
    evaluate(fn: unknown, arg?: unknown): Promise<unknown>;
    url(): string;
    close(): Promise<void>;
  }) {}

  goto(url: string, options?: SnapNavigationOptions): Promise<unknown> {
    return this.page.goto(url, {
      waitUntil: options?.waitUntil ?? "domcontentloaded",
      ...(options?.timeout === undefined ? {} : { timeout: options.timeout }),
    });
  }

  async evaluate<T = unknown>(script: string, arg?: unknown): Promise<T> {
    const fn = new AsyncFunction("arg", script);
    return (await this.page.evaluate(fn, arg)) as T;
  }

  url(): string {
    return this.page.url();
  }

  close(): Promise<void> {
    return this.page.close();
  }
}

class PlaywrightContext implements SnapContextLike {
  constructor(private readonly context: {
    addCookies(cookies: PlaywrightCookieParam[]): Promise<void>;
    newPage(): Promise<unknown>;
    cookies(): Promise<unknown>;
    close(): Promise<void>;
  }) {}

  addCookies(cookies: PlaywrightCookieParam[]): Promise<void> {
    return this.context.addCookies(cookies);
  }

  async newPage(): Promise<SnapPageLike> {
    const page = await this.context.newPage();
    return new PlaywrightPage(page as never);
  }

  cookies(): Promise<unknown> {
    return this.context.cookies();
  }

  close(): Promise<void> {
    return this.context.close();
  }
}

class PlaywrightBrowser implements SnapBrowserLike {
  constructor(private readonly browser: {
    newContext(options: unknown): Promise<unknown>;
    close(): Promise<void>;
  }) {}

  async newContext(options: SnapContextOptions): Promise<SnapContextLike> {
    const context = await this.browser.newContext({
      userAgent: options.userAgent,
      viewport: options.viewport ?? { width: 1440, height: 900 },
      locale: options.locale ?? "en-US",
    });
    return new PlaywrightContext(context as never);
  }

  close(): Promise<void> {
    return this.browser.close();
  }
}

/**
 * Real Chromium driver. Playwright is imported lazily so health checks and
 * unit tests do not pay for loading the driver.
 */
export class PlaywrightBrowserDriver implements BrowserDriver {
  constructor(private readonly defaultExecutablePath = "") {}

  async launch(options: BrowserLaunchOptions = {}): Promise<SnapBrowserLike> {
    const { chromium } = await import("playwright");
    const executablePath =
      options.executablePath ??
      (this.defaultExecutablePath === "" ? undefined : this.defaultExecutablePath);
    const browser = await chromium.launch({
      headless: options.headless ?? true,
      args: options.args ?? DEFAULT_ARGS,
      timeout: options.timeout ?? 8_000,
      ...(executablePath === undefined ? {} : { executablePath }),
    });
    return new PlaywrightBrowser(browser as never);
  }
}
