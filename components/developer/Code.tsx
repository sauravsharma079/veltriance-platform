"use client";

import { useState } from "react";
import { textButton } from "@/components/FormParts";

/** Something to copy. */
export function Code({ text }: { text: string }) {
  const [said, setSaid] = useState("");
  async function copy() {
    try { await navigator.clipboard.writeText(text); setSaid("Copied"); } catch { setSaid("Select it and copy"); }
    setTimeout(() => setSaid(""), 2500);
  }
  return <div className="mt-1.5 flex items-start gap-4 rounded-lg bg-gray-50 px-4 py-3"><pre className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-[13px] leading-relaxed text-gray-900">{text}</pre><button type="button" onClick={copy} aria-live="polite" className={`${textButton} shrink-0`}>{said || "Copy"}</button></div>;
}
