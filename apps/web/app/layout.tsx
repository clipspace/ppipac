import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "ppipac",
  description: "Self-hosted universal messaging hub",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-neutral-950 text-neutral-100 antialiased">
        {children}
      </body>
    </html>
  );
}
