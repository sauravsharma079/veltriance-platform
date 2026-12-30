import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { KeepRefreshing } from "@/components/KeepRefreshing";
import { LoadProblem } from "@/components/LoadProblem";
import "./globals.css";

const plexSans = IBM_Plex_Sans({ subsets: ["latin", "latin-ext"], variable: "--font-plex-sans", display: "swap" });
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
    <html lang="en" className={`h-full antialiased ${plexSans.variable} ${plexMono.variable}`}>
      <body className="min-h-full flex flex-col">{children}<LoadProblem /><KeepRefreshing /></body>
    </html>
  );
}
