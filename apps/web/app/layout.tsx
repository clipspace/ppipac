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
