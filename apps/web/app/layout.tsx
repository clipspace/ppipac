import type { Metadata, Viewport } from "next";
import {
  Bricolage_Grotesque,
  Instrument_Sans,
  Jost,
  Unbounded,
} from "next/font/google";

import { AppearanceProvider } from "@/components/appearance-provider";
import { Providers } from "@/components/providers";
import { appearanceBootScript } from "@/lib/appearance";
import { I18nProvider } from "@/lib/i18n/provider";

import "./globals.css";

/* The same pair as the ClipSpace showcase: Bricolage Grotesque for display,
   Instrument Sans for the interface and the reading column. globals.css maps
   these onto --font-ui / --font-reading so existing components are untouched. */
const bricolage = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
  display: "swap",
});

const instrument = Instrument_Sans({
  variable: "--font-body",
  subsets: ["latin"],
  style: ["normal", "italic"],
  display: "swap",
});

/* YORD's type pair: Jost for body/interface, Unbounded for display. The
   variables are only used by html[data-appearance="yord"] in globals.css. */
const jost = Jost({
  variable: "--font-jost",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});

const unbounded = Unbounded({
  variable: "--font-unbounded",
  subsets: ["latin"],
  weight: ["700"],
  display: "swap",
});

function metadataBase(): URL {
  const candidate =
    process.env.NEXT_PUBLIC_SITE_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    "http://localhost:3000";
  try {
    return new URL(candidate);
  } catch {
    return new URL("http://localhost:3000");
  }
}

// Browsers keep favicons long past their cache headers; raise it with a new icon.
const ICON_VERSION = "?v=2";

export const metadata: Metadata = {
  metadataBase: metadataBase(),
  title: {
    default: "ppipac",
    template: "%s · ppipac",
  },
  description:
    "A self-hosted control room for conversations that live on your machine.",
  applicationName: "ppipac",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: `/brand/favicon.svg${ICON_VERSION}`, type: "image/svg+xml" },
      { url: `/brand/app/favicon-32.png${ICON_VERSION}`, sizes: "32x32", type: "image/png" },
      { url: `/brand/app/favicon-16.png${ICON_VERSION}`, sizes: "16x16", type: "image/png" },
    ],
    apple: [
      {
        url: `/brand/app/apple-touch-icon-180.png${ICON_VERSION}`,
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
  openGraph: {
    type: "website",
    siteName: "ppipac",
    title: "ppipac",
    description:
      "A self-hosted control room for conversations that live on your machine.",
    images: [
      {
        url: "/brand/social/og-1200x630.png",
        width: 1200,
        height: 630,
        alt: "ppipac — one calm place for every conversation",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "ppipac",
    description:
      "A self-hosted control room for conversations that live on your machine.",
    images: ["/brand/social/og-1200x630.png"],
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "dark light",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
    { media: "(prefers-color-scheme: light)", color: "#f5f4f5" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      data-appearance="yord"
      data-appearance-scheme="dark"
      suppressHydrationWarning
      className={`${instrument.variable} ${bricolage.variable} ${jost.variable} ${unbounded.variable}`}
    >
      <body className="min-h-dvh bg-paper font-sans text-ink antialiased selection:bg-signal selection:text-paper">
        {/* Runs before the rest of the body is painted, so the stored
            appearance is already on <html> and there is no flash of the house
            theme. Keep in sync with lib/appearance.ts. */}
        <script
          id="appearance-boot"
          dangerouslySetInnerHTML={{ __html: appearanceBootScript() }}
        />
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <I18nProvider>
          <AppearanceProvider>
            <Providers>{children}</Providers>
          </AppearanceProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
