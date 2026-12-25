import type { Metadata, Viewport } from "next";
import { Mukta, Rozha_One } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

// Two Indian typefaces with Devanagari: a sign painter's display face and a plain text face.
const display = Rozha_One({ weight: "400", subsets: ["latin"], variable: "--font-display" });
const body = Mukta({ weight: ["400", "500", "600", "700"], subsets: ["latin"], variable: "--font-body" });

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Say what you feel like eating. Genie finds it, checks your allergies and orders it.",
};
export const viewport: Viewport = { themeColor: "#f2f6f0" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
