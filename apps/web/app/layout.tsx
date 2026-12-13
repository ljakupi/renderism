import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

// The width axis is what lets one family serve as the name (wide), the text and the figures (narrow).
// Served from the app itself, so no page load or build reaches Google. The files are the Latin and
// Latin Extended subsets with both axes (weight 100 to 900, width 62 % to 125 %) from
// @fontsource-variable/archivo 5.3.1 (files/archivo-latin-wdth-normal.woff2 and
// files/archivo-latin-ext-wdth-normal.woff2), with that package's unicode ranges; licence in fonts/OFL.txt.
// next/font/local sets no unicode-range per file, so each subset is its own call under one family name,
// and the browser fetches the Latin Extended file only for a page that uses one of its letters.
// next/font takes literal values only, so the shared declarations are written out in both.
// Trap: next/font names the family in --font-archivo after the const (`archivo`), not after the
// declared font-family; it matches "Archivo" only because CSS family names ignore case. Keep the name.

const archivo = localFont({
  src: [{ path: "./fonts/archivo-latin-wdth-normal.woff2", weight: "100 900", style: "normal" }],
  declarations: [
    { prop: "font-family", value: "Archivo" },
    { prop: "font-stretch", value: "62% 125%" },
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
  display: "swap",
  variable: "--font-archivo",
});

// Only its @font-face is needed: it adds glyphs to the family above.
const archivoLatinExtended = localFont({
  src: [{ path: "./fonts/archivo-latin-ext-wdth-normal.woff2", weight: "100 900", style: "normal" }],
  declarations: [
    { prop: "font-family", value: "Archivo" },
    { prop: "font-stretch", value: "62% 125%" },
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

export const metadata: Metadata = { title: "Renderism", description: "Photographs of buildings that are not built yet" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable}>
      <body>{children}</body>
    </html>
  );
}
