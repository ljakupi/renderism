import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Renderism", description: "From plan to photoreal renders and an interactive tour" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
