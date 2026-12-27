import type { PlaywrightCookieParam } from "../cookies.js";

export interface SnapNavigationOptions {
  waitUntil?: "domcontentloaded" | "load";
  timeout?: number;
}

/**
 * Minimal page/context/browser interfaces. Everything above this layer is
 * injectable so unit tests never need a real Chromium binary or Snapchat
 * account.
 */
export interface SnapPageLike {
  goto(url: string, options?: SnapNavigationOptions): Promise<unknown>;
  evaluate<T = unknown>(script: string, arg?: unknown): Promise<T>;
  url(): string;
  close(): Promise<void>;
}

export interface SnapContextOptions {
  userAgent: string;
  viewport?: { width: number; height: number };
  locale?: string;
}

export interface SnapContextLike {
  addCookies(cookies: PlaywrightCookieParam[]): Promise<void>;
  newPage(): Promise<SnapPageLike>;
  cookies(): Promise<unknown>;
  close(): Promise<void>;
}

export interface SnapBrowserLike {
  newContext(options: SnapContextOptions): Promise<SnapContextLike>;
  close(): Promise<void>;
}

export interface BrowserLaunchOptions {
  headless?: boolean;
  executablePath?: string;
  args?: string[];
  timeout?: number;
}

export interface BrowserDriver {
  launch(options?: BrowserLaunchOptions): Promise<SnapBrowserLike>;
}
