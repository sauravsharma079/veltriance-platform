"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { request } from "@/lib/request";

export type Call = { url: string; method?: string; body?: object | FormData };

/** Runs one or more calls in order, then refreshes the page behind them. Stops at the first failure and always shows it. */
export function useAction() {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // On a large page React can receive the refreshed content and never show it, leaving the buttons stuck, until
  // something else on the page changes. A small update while we wait makes it look again.
  const [, nudge] = useState(0);
  useEffect(() => {
    if (!refreshing) return;
    const t = setInterval(() => nudge(n => n + 1), 300);
    return () => clearInterval(t);
  }, [refreshing]);
  async function run(name: string, ...calls: Call[]): Promise<Record<string, unknown> | null> {
    setSending(name); setError(null);
    let last: Record<string, unknown> = {};
    try {
      for (const c of calls) {
        const res = await request(c.url, { method: c.method ?? "POST", ...(c.body instanceof FormData ? { body: c.body } : c.body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(c.body) }) });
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
