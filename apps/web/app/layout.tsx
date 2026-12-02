import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";

import { Providers } from "@/components/providers";

import "./globals.css";

const ui = localFont({
  src: "../public/fonts/familjen-grotesk-latin.woff2",
  variable: "--font-ui",
  weight: "400 700",
  style: "normal",
  display: "swap",
  preload: true,
  fallback: ["system-ui", "sans-serif"],
});

const reading = localFont({
  src: "../public/fonts/literata-latin.woff2",
  variable: "--font-reading",
  weight: "200 900",
  style: "normal",
  display: "swap",
  preload: true,
  fallback: ["Georgia", "serif"],
});

const readingItalic = localFont({
  src: "../public/fonts/literata-italic-latin.woff2",
  variable: "--font-reading-italic",
  weight: "200 900",
  style: "italic",
  display: "swap",
  preload: false,
  fallback: ["Georgia", "serif"],
});

export const metadata: Metadata = {
  title: {
    default: "ppipac",
    template: "%s · ppipac",
  },
  description:
    "A self-hosted control room for conversations that live on your machine.",
  applicationName: "ppipac",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#e8ece4" },
    { media: "(prefers-color-scheme: dark)", color: "#111711" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${ui.variable} ${reading.variable} ${readingItalic.variable}`}
    >
      <body className="min-h-dvh bg-paper font-sans text-ink antialiased">
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
