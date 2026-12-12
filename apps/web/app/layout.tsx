import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

// The width axis is what lets one family serve as the name (wide), the text and the figures (narrow).
// Served from the app itself, so no page load or build reaches Google. The file is the Latin subset
// with both axes (weight 100 to 900, width 62 % to 125 %) from @fontsource-variable/archivo 5.3.1,
// files/archivo-latin-wdth-normal.woff2; licence in fonts/OFL.txt.
const archivo = localFont({
  src: [{ path: "./fonts/archivo-latin-wdth-normal.woff2", weight: "100 900", style: "normal" }],
  declarations: [{ prop: "font-stretch", value: "62% 125%" }],
  display: "swap",
  variable: "--font-archivo",
});

export const metadata: Metadata = { title: "Renderism", description: "Photographs of buildings that are not built yet" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable}>
      <body>{children}</body>
    </html>
  );
}
