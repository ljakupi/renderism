import type { Metadata } from "next";
import { Archivo } from "next/font/google";
import "./globals.css";

// The width axis is what lets one family serve as the name (wide), the text and the figures (narrow).
const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], display: "swap", variable: "--font-archivo" });

export const metadata: Metadata = { title: "Renderism", description: "Photographs of buildings that are not built yet" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable}>
      <body>{children}</body>
    </html>
  );
}
