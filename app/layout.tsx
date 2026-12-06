import type { Metadata, Viewport } from "next";
import "./globals.css";
// KaTeX's stylesheet and its fonts are part of the build, never a CDN: the app has to work offline and
// install on a phone. Next copies the woff2 files it references into the static output and rewrites the
// urls, so the basePath applies to them like every other asset.
import "katex/dist/katex.min.css";
import ProseHydrator from "@/components/ProseHydrator";
import { THEME_BOOT } from "@/lib/theme";

const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

export const metadata: Metadata = {
  title: "MindCraft",
  description: "Local-first markdown notes with [[links]], backlinks and a graph. Installs on your phone.",
  manifest: `${base}/manifest.webmanifest`,
  icons: { icon: `${base}/icons/icon-192.png`, apple: `${base}/icons/icon-192.png` },
  appleWebApp: { capable: true, title: "MindCraft", statusBarStyle: "black-translucent" },
};
export const viewport: Viewport = { themeColor: "#0C0D10", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* Sets the saved theme before the first paint. Allowed by its hash in the CSP. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body>
        <ProseHydrator />{children}</body>
    </html>
  );
}
