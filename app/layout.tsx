import type { Metadata } from "next";
import { Hanken_Grotesk, IBM_Plex_Mono, Mona_Sans } from "next/font/google";
import { KeepRefreshing } from "@/components/KeepRefreshing";
import { LoadProblem } from "@/components/LoadProblem";
import "./globals.css";

const hanken = Hanken_Grotesk({ subsets: ["latin", "latin-ext"], variable: "--font-hanken", display: "swap" });
const mona = Mona_Sans({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--font-mona", display: "swap" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Ocriwa Procurement Platform",
  description: "AI-assisted intake, supplier management, and requisition routing for Ocriwa.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`h-full antialiased ${hanken.variable} ${mona.variable} ${plexMono.variable}`}>
      <body className="min-h-full flex flex-col">{children}<LoadProblem /><KeepRefreshing /></body>
    </html>
  );
}
