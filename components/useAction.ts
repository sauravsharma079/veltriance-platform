"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { request } from "@/lib/request";

export type Call = { url: string; method?: string; body?: object | FormData };

/** Heard by KeepRefreshing, which is on every page. */
export const REFRESHING = "ocriwa:refreshing";

/** Runs one or more calls in order, then refreshes the page behind them. Stops at the first failure and always shows it. */
export function useAction() {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => { startTransition(() => router.refresh()); window.dispatchEvent(new Event(REFRESHING)); };
  async function run(name: string, ...calls: Call[]): Promise<Record<string, unknown> | null> {
    setSending(name); setError(null);
    let last: Record<string, unknown> = {};
    try {
      for (const c of calls) {
        const res = await request(c.url, { method: c.method ?? "POST", ...(c.body instanceof FormData ? { body: c.body } : c.body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(c.body) }) });
        last = (await res.json().catch(() => null)) ?? {};
        if (!res.ok) { setError(typeof last.error === "string" ? last.error : "That didn't go through. Please try again."); refresh(); return null; }
      }
      refresh();
      return last;
    } catch { setError("Couldn't reach the server. Check your connection and try again."); return null; }
    finally { setSending(null); }
  }
  return { run, error, setError, busy: sending !== null || refreshing, sending };
}
