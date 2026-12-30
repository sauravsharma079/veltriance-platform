"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUp, MessageCircle, X } from "lucide-react";
import type { Found } from "@/lib/assistant";
import { request } from "@/lib/request";

type Said = { q: string; a: Found | null };
const STARTERS = ["Where are my requests?", "What's waiting for me?", "Who approves what I buy?"];
const ON_SUPPLIERS = ["Which suppliers aren't approved yet?", "Add a new supplier"], ON_ONE = ["What do they still need to send?", "Why do they have this risk rating?"];

/** A small helper on every page: finds a request or order, and starts new ones. The request page has the full assistant instead. */
export function PageAgent() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<Said[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null), box = useRef<HTMLInputElement>(null), opener = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) { box.current?.focus(); } }, [open]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [said]);
  // The pages for adding a supplier or a request are assistants themselves; the admin pages explain themselves.
  if (["/dashboard/admin", "/dashboard/suppliers/new", "/dashboard/suppliers/upload", "/dashboard/intake"].some(p => pathname.startsWith(p))) return null;

  const suppliers = pathname.startsWith("/dashboard/suppliers"), one = pathname.match(/^\/dashboard\/suppliers\/([0-9a-f-]{36})/)?.[1], starters = one ? ON_ONE : suppliers ? ON_SUPPLIERS : STARTERS;
  const close = () => { setOpen(false); opener.current?.focus(); };
  async function ask(q: string) {
    if (!q.trim() || busy) return;
    setBusy(true); setText(""); setSaid(s => [...s, { q: q.trim(), a: null }]);
    const res = await request(`/api/assistant?q=${encodeURIComponent(q.trim())}${suppliers ? "&on=suppliers" : ""}${one ? `&supplier=${one}` : ""}`), d = await res.json().catch(() => null);
    const a: Found = res.ok && d?.text ? d : { text: d?.error ?? "I couldn't look that up just now. Please try again.", links: [] };
    setSaid(s => s.map((x, i) => (i === s.length - 1 ? { ...x, a } : x))); setBusy(false);
  }

  return (
    <div className="print:hidden">
      <button ref={opener} onClick={() => setOpen(v => !v)} aria-expanded={open} aria-label={open ? "Close the assistant" : "Open the assistant"}
        className="fixed bottom-6 right-6 z-40 flex size-12 items-center justify-center rounded-full bg-brand text-white shadow-lg transition-colors hover:bg-brand-hover">
        {open ? <X className="size-5" /> : <MessageCircle className="size-5" />}
      </button>
      {open && (
        <section aria-label="Assistant" onKeyDown={e => { if (e.key === "Escape") close(); }} className="fixed bottom-22 right-4 z-40 flex max-h-[min(32rem,calc(100vh-8rem))] w-[min(23rem,calc(100vw-2rem))] flex-col rounded-xl border border-gray-200 bg-white shadow-xl sm:right-6">
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            <h2 className="text-base font-semibold text-gray-900">How can I help?</h2>
            {said.length === 0 ? (
              <>
                <p className="mt-1 text-sm text-gray-600">{suppliers ? "Ask about a supplier by name, or tell me who you want to add." : "Give me a request or order number, or tell me what you want to buy."}</p>
                <ul className="mt-4 space-y-2">{starters.map(x => <li key={x}><button onClick={() => ask(x)} className="text-left text-sm font-medium text-brand underline-offset-2 hover:underline">{x}</button></li>)}</ul>
              </>
            ) : (
              <ol aria-live="polite" className="mt-4 space-y-5">
                {said.map((s, i) => (
                  <li key={i}>
                    <p className="ml-auto w-fit max-w-[85%] break-words rounded-2xl rounded-br-md bg-brand-soft px-3.5 py-2 text-sm text-gray-900">{s.q}</p>
                    <div className="mt-2.5 text-sm text-gray-900">
                      {s.a ? <p>{s.a.text}</p> : <p className="text-gray-500">One moment…</p>}
                      {!!s.a?.links.length && <ul className="mt-2 space-y-2">{s.a.links.map(l => <li key={l.href}><Link href={l.href} onClick={() => setOpen(false)} className="break-words font-medium text-brand underline-offset-2 hover:underline">{l.label}</Link>{l.detail && <p className="text-gray-500">{l.detail}</p>}</li>)}</ul>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
            <div ref={end} />
          </div>
          <form onSubmit={e => { e.preventDefault(); ask(text); }} className="flex items-center gap-2 border-t border-gray-200 p-3">
            <label htmlFor="page-agent" className="sr-only">Ask the assistant</label>
            <input id="page-agent" ref={box} value={text} onChange={e => setText(e.target.value)} maxLength={1500} placeholder={suppliers ? "Name a supplier, or ask a question" : "REQ-2026-00012, or what you need"} className="h-10 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-sm outline-none focus:border-brand focus:ring-1 focus:ring-brand" />
            <button type="submit" disabled={!text.trim() || busy} aria-label="Ask" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand text-white transition-colors hover:bg-brand-hover disabled:opacity-40"><ArrowUp className="size-4" strokeWidth={2.5} /></button>
          </form>
        </section>
      )}
    </div>
  );
}
