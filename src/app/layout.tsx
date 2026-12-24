import type { Metadata, Viewport } from "next";
import { Instrument_Serif, Manrope } from "next/font/google";
import "./globals.css";

const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--serif" });
const sans = Manrope({ subsets: ["latin"], variable: "--sans" });

const SITE = process.env.SITE_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3200");
const DESCRIPTION = "Your own clothes, styled by an AI stylist and designer and shown on you, in a 3D home with a closet, an atelier and a lookbook.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: "Chic Compile · your wardrobe, styled on you",
  description: DESCRIPTION,
  applicationName: "Chic Compile",
  openGraph: { title: "Chic Compile", description: DESCRIPTION, type: "website", siteName: "Chic Compile", locale: "en_IN" },
  twitter: { card: "summary_large_image", title: "Chic Compile", description: DESCRIPTION },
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
