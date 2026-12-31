"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowUp, MessageCircle, X } from "lucide-react";
import { Answer, Suggestions } from "@/components/Answer";
import { textButton } from "@/components/styles";
import { areaOfPage, AREAS, starters, type Who } from "@/lib/assistant/areas";
import type { Found } from "@/lib/assistant/types";
import { request } from "@/lib/request";

type Said = { q: string; at: string; a: Found | null };

/** The assistant on every page. It answers from the records and explains how things are done, for whoever is signed in. */
export function PageAgent({ role, modules }: Who) {
  const pathname = usePathname(), tab = useSearchParams().get("tab");
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<Said[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const last = useRef<HTMLLIElement>(null), box = useRef<HTMLInputElement>(null), opener = useRef<HTMLButtonElement>(null), talk = useRef(0);
  useEffect(() => { if (open) box.current?.focus(); }, [open]);
  // The start of an answer is what to read first, so that's what's brought into view.
  useEffect(() => { last.current?.scrollIntoView({ block: "start" }); }, [said, open]);
  // These two pages are assistants themselves.
  if (pathname === "/dashboard/intake" || pathname === "/dashboard/suppliers/new") return null;

  const who = { role, modules }, area = areaOfPage(pathname, tab), close = () => { setOpen(false); opener.current?.focus(); };
  // On a small screen the panel would hide the page it has just opened.
  const go = () => { if (window.innerWidth < 1024) setOpen(false); };
  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const mine = talk.current, before = said.map(s => s.q).slice(-3), prior = said.at(-1), about = prior?.at === pathname ? prior.a?.about : null;
    setBusy(true); setText(""); setSaid(s => [...s, { q, at: pathname, a: null }]);
    const res = await request("/api/assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q, path: pathname, tab, last: about ?? null, before }) }), d = await res.json().catch(() => null);
    setBusy(false);
    if (talk.current !== mine) return; // started again in the meantime
    const a: Found = res.ok && d?.text ? d : { text: d?.error ?? "I couldn't look that up just now. Please try again.", links: [], next: [q] };
    setSaid(s => s.map((x, i) => (i === s.length - 1 ? { ...x, a } : x)));
    box.current?.focus();
  }
  function restart() { talk.current++; setSaid([]); setText(""); box.current?.focus(); }

  return (
    <div className="print:hidden">
      <button ref={opener} onClick={() => setOpen(v => !v)} aria-expanded={open} aria-label={open ? "Close the assistant" : "Open the assistant"}
        className="fixed bottom-6 right-6 z-40 flex size-12 items-center justify-center rounded-full bg-brand text-white shadow-lg transition-colors hover:bg-brand-hover">
        {open ? <X className="size-5" /> : <MessageCircle className="size-5" />}
      </button>
      {open && (
        <section aria-label="Assistant" onKeyDown={e => { if (e.key === "Escape") close(); }} className="fixed bottom-22 right-4 z-40 flex max-h-[min(44rem,calc(100dvh-7rem))] w-[min(28rem,calc(100vw-2rem))] flex-col rounded-xl border border-gray-200 bg-white shadow-xl sm:right-6">
          <header className="flex items-baseline justify-between gap-4 border-b border-gray-200 px-5 py-3.5">
            <h2 className="text-base font-semibold text-gray-900">Ask Ocriwa</h2>
            {said.length > 0 && <button type="button" onClick={restart} className={textButton}>Start again</button>}
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {said.length === 0 ? (
              <>
                <p className="mb-4 text-sm leading-relaxed text-gray-600">Ask about anything you can open here{area && AREAS[area].label !== "Today" ? `, starting with this page` : ""}. I&apos;ll look it up, or show you how it&apos;s done.</p>
                <Suggestions qs={[...new Set([...starters(pathname, tab, who).slice(0, 4), "What can you help with?"])]} onAsk={ask} />
              </>
            ) : (
              <ol aria-live="polite" className="space-y-6">
                {said.map((s, i) => (
                  <li key={i} ref={i === said.length - 1 ? last : undefined} className="scroll-mt-4">
                    <p className="mb-3 ml-auto w-fit max-w-[85%] break-words rounded-2xl rounded-br-md bg-brand-soft px-3.5 py-2 text-sm text-gray-900"><span className="sr-only">You: </span>{s.q}</p>
                    {s.a ? <Answer a={s.a} onAsk={i === said.length - 1 ? ask : undefined} onGo={go} /> : <p className="text-sm text-gray-600">Looking that up…</p>}
                  </li>
                ))}
              </ol>
            )}
          </div>
          <form onSubmit={e => { e.preventDefault(); ask(text); }} className="flex items-center gap-2 border-t border-gray-200 p-3">
            <label htmlFor="page-agent" className="sr-only">Ask the assistant</label>
            <input id="page-agent" ref={box} value={text} onChange={e => setText(e.target.value)} maxLength={1500} autoComplete="off" placeholder="Ask a question, or say what you need" className="h-10 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-sm outline-none focus:border-brand focus:ring-1 focus:ring-brand" />
            <button type="submit" disabled={!text.trim() || busy} aria-label="Ask" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand text-white transition-colors hover:bg-brand-hover disabled:opacity-40"><ArrowUp className="size-4" strokeWidth={2.5} /></button>
          </form>
        </section>
      )}
    </div>
  );
}
