import type { Metadata, Viewport } from "next";
import "./globals.css";

const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

export const metadata: Metadata = {
  title: "MindCraft",
  description: "Local-first markdown notes with [[links]], backlinks and a graph. Installs on your phone.",
  manifest: `${base}/manifest.webmanifest`,
  icons: { icon: `${base}/icons/icon-192.png`, apple: `${base}/icons/icon-192.png` },
  appleWebApp: { capable: true, title: "MindCraft", statusBarStyle: "black-translucent" },
};
export const viewport: Viewport = { themeColor: "#1e1e1e", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
