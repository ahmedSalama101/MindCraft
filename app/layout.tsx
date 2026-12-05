import type { Metadata, Viewport } from "next";
import "./globals.css";
import { THEME_BOOT } from "@/lib/theme";

const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

export const metadata: Metadata = {
  title: "MindCraft",
  description: "Local-first markdown notes with [[links]], backlinks and a graph. Installs on your phone.",
  manifest: `${base}/manifest.webmanifest`,
  icons: {
    // The favicon is the small-size variant: below 24px the mark drops its vertices, because at a true
    // 16px raster the three dots merge into the stroke ends. iOS does not use the favicon on the home
    // screen, it uses apple-touch-icon-180, which keeps the full mark and lets the OS round it.
    icon: [
      { url: `${base}/icons/favicon-16.png`, sizes: "16x16", type: "image/png" },
      { url: `${base}/icons/favicon-32.png`, sizes: "32x32", type: "image/png" },
      { url: `${base}/brand/favicon.svg`, type: "image/svg+xml" },
      { url: `${base}/icons/icon-192.png`, sizes: "192x192", type: "image/png" },
    ],
    shortcut: `${base}/icons/favicon-32.png`,
    apple: [{ url: `${base}/icons/apple-touch-icon-180.png`, sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: { capable: true, title: "MindCraft", statusBarStyle: "black-translucent" },
};
export const viewport: Viewport = { themeColor: "#11151B", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* Sets the saved theme before the first paint. Allowed by its hash in the CSP. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
