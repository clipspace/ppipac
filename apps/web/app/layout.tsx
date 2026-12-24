import type { Metadata, Viewport } from "next";

import { M3ThemeProvider } from "@/components/m3-theme-provider";
import { Providers } from "@/components/providers";
import { I18nProvider } from "@/lib/i18n/provider";
import { META_THEME_COLOR, schemeBootScript } from "@/lib/m3";

import "./globals.css";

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
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/app/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/app/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [
      {
        url: "/brand/app/apple-touch-icon-180.png",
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
  themeColor: META_THEME_COLOR.light,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      data-m3-scheme="light"
      suppressHydrationWarning
    >
      <head>
        {/* Pre-paint scheme boot: reads only ppipac.m3.scheme, deletes legacy
            appearance keys, sets data-m3-scheme before the first paint. */}
        <script
          id="m3-scheme-boot"
          dangerouslySetInnerHTML={{ __html: schemeBootScript() }}
        />
        <link
          rel="preload"
          href="/fonts/roboto/roboto-latin.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
      </head>
      <body className="min-h-dvh bg-surface font-sans text-on-surface antialiased">
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <I18nProvider>
          <M3ThemeProvider>
            <Providers>{children}</Providers>
          </M3ThemeProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
