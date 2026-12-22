import type { Metadata, Viewport } from "next";
import { Instrument_Serif, Manrope } from "next/font/google";
import "./globals.css";

const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--serif" });
const sans = Manrope({ subsets: ["latin"], variable: "--sans" });

export const metadata: Metadata = {
  title: "Chic Compile",
  description: "Walk through your home while an AI designer restyles the clothes you already own, on a 3D you.",
};

export const viewport: Viewport = {
  themeColor: "#ece7df",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable}`}>
      <body>{children}</body>
    </html>
  );
}
