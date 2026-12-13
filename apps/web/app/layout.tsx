import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Instrument_Sans } from "next/font/google";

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
  themeColor: "#131f1a",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      data-appearance="ppipac"
      data-appearance-scheme="dark"
      className={`${instrument.variable} ${bricolage.variable}`}
    >
      <body className="min-h-dvh bg-paper font-sans text-ink antialiased">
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
