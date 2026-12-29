"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

type Call = { url: string; method?: string; body?: object };

/** Runs one or more calls in order, then refreshes the page behind them. Stops at the first failure and always shows it. */
export function useAction() {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(name: string, ...calls: Call[]): Promise<Record<string, unknown> | null> {
    setSending(name); setError(null);
    let last: Record<string, unknown> = {};
    try {
      for (const c of calls) {
        const res = await fetch(c.url, { method: c.method ?? "POST", ...(c.body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(c.body) }) });
        last = (await res.json().catch(() => null)) ?? {};
        if (!res.ok) { setError(typeof last.error === "string" ? last.error : "That didn't go through. Please try again."); startTransition(() => router.refresh()); return null; }
      }
      startTransition(() => router.refresh());
      return last;
    } catch { setError("Couldn't reach the server. Check your connection and try again."); return null; }
    finally { setSending(null); }
  }
  return { run, error, setError, busy: sending !== null || refreshing, sending };
}
