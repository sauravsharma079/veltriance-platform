"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowUp, X } from "lucide-react";
import { Err, primary, secondary, textButton } from "@/components/FormParts";
import { day, money } from "@/lib/format";
import { asRequest, draftTotal, type Ask, type Draft } from "@/lib/intake/draft";
import type { CodeRow } from "@/lib/intake/assist";
import type { Preview } from "@/lib/intake/preview";
import { request } from "@/lib/request";

type Said = { who: "you" | "us"; text: string };
type State = { draft: Draft | null; said: Said[]; ask: Ask | null; preview: Preview | null; stop: string | null; /** Missing on a draft kept from before. */ codes?: CodeRow[] };
type Body = { message?: string; choice?: { field: string; value: string; kind: "pick" | "skip" | "change" } };

const START: State = { draft: null, said: [], ask: null, preview: null, stop: null };
const EXAMPLES = ["10 laptops for the new design team, about 60,000 each, by the end of next month", "Office cleaning for six months from Sparkle Facilities", "200 branded notebooks for the March conference"];
/** The form picks a half-written request up from here. */
export const HANDOVER = "intake-handover";

export function IntakeAssistant({ userId, say }: { userId: string; say?: string }) {
  const router = useRouter(), KEY = `intake:${userId}`;
  const [s, setS] = useState<State>(START);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"thinking" | "submitting" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ body: Body; shown: string } | null>(null);
  const state = useRef(s), box = useRef<HTMLTextAreaElement>(null), end = useRef<HTMLDivElement>(null), started = useRef(false);

  const keep = useCallback((next: State) => {
    state.current = next; setS(next);
    try { if (next.draft) sessionStorage.setItem(KEY, JSON.stringify(next)); else sessionStorage.removeItem(KEY); } catch { /* private window: it just isn't remembered */ }
  }, [KEY]);

  const turn = useCallback(async (body: Body, shown: string) => {
    const before = state.current;
    setBusy("thinking"); setError(null); setFailed(null); setText("");
    keep({ ...before, said: [...before.said, { who: "you", text: shown }] });
    const res = await request("/api/intake/assist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draft: before.draft, asked: before.ask?.field ?? null, ...body }) });
    const r = await res.json().catch(() => null);
    setBusy(null);
    if (!res.ok || !r?.draft) { keep(before); setFailed({ body, shown }); setError(r?.error ?? "That didn't go through. Please try again."); return; }
    const words = [...r.notes, r.ask?.text ?? (r.stop ? r.stop : "That's everything. Check it, then submit.")];
    keep({ draft: r.draft, ask: r.ask, preview: r.preview, stop: r.stop, codes: r.codes, said: [...state.current.said, { who: "us", text: words.join(" ") }] });
    box.current?.focus();
  }, [keep]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (say?.trim()) { window.history.replaceState(null, "", "/dashboard/intake"); turn({ message: say.trim() }, say.trim()); return; }
    try { const old = sessionStorage.getItem(KEY); if (old) { const x = JSON.parse(old) as State; if (x.draft) { state.current = x; setS(x); } } } catch { /* nothing kept, or not ours */ }
  }, [KEY, say, turn]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [s.said.length, busy]);

  const send = () => { const t = text.trim(); if (t && !busy) turn({ message: t }, t); };
  const pick = (value: string, label: string) => s.ask && turn({ choice: { field: s.ask.field, value, kind: "pick" } }, label);
  const change = (field: string, what: string) => turn({ choice: { field, value: "", kind: "change" } }, what);
  function restart() { keep(START); setError(null); setFailed(null); setText(""); box.current?.focus(); }
  function openForm() { try { if (s.draft) sessionStorage.setItem(HANDOVER, JSON.stringify(s.draft)); } catch { /* the form just starts empty */ } router.push(s.draft ? "/dashboard/intake/form?from=assistant" : "/dashboard/intake/form"); }
  async function submit() {
    if (!s.draft) return;
    setBusy("submitting"); setError(null);
    const res = await request("/api/intake/submit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(asRequest(s.draft)) });
    const r = await res.json().catch(() => null);
    if (!res.ok || !r?.requisition) { setBusy(null); setError(r?.error ?? "Your request couldn't be submitted. Please try again."); return; }
    try { sessionStorage.removeItem(KEY); } catch { /* as above */ }
    router.push(`/dashboard/requisitions/${r.requisition.id}`);
  }

  const d = s.draft, begun = s.said.length > 0;
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">What do you need?</h1>
          <p className="mt-1 max-w-[60ch] text-sm text-gray-600">Say it in your own words. We work out the rest, ask only for what&apos;s missing, and show you who approves it before anything is sent.</p>
        </div>
        <div className="flex gap-5">{begun && <button onClick={restart} disabled={!!busy} className={textButton}>Start again</button>}<button onClick={openForm} disabled={!!busy} className={textButton}>{d?.lines.length ? "Finish in the form" : "Use the form instead"}</button></div>
      </header>

      <div className={`mt-8 grid gap-10 ${d?.lines.length ? "lg:grid-cols-[minmax(0,1fr)_24rem]" : ""}`}>
        <section aria-label="Conversation" className="flex min-w-0 max-w-2xl flex-col">
          {begun && (
            <ol aria-live="polite" className="mb-5 space-y-4">
              {s.said.map((m, i) => (
                <li key={i} className={m.who === "you" ? "flex justify-end" : ""}>
                  <span className="sr-only">{m.who === "you" ? "You: " : "Ocriwa: "}</span>
                  <p className={`max-w-[54ch] whitespace-pre-line break-words text-[15px] leading-relaxed ${m.who === "you" ? "rounded-2xl rounded-br-md bg-brand-soft px-4 py-2.5 text-gray-900" : i === s.said.length - 1 ? "font-medium text-gray-900" : "text-gray-600"}`}>{m.text}</p>
                </li>
              ))}
              {busy === "thinking" && <li><p className="text-[15px] text-gray-500">One moment…</p></li>}
            </ol>
          )}

          {s.ask && busy !== "thinking" && (s.ask.options.length > 0 || s.ask.skip) && (
            <div className="mb-5 flex flex-wrap gap-2">
              {s.ask.options.map(o => (
                <button key={o.value} onClick={() => pick(o.value, o.label)} className="rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-left text-sm text-gray-900 transition-colors hover:border-brand hover:bg-brand-soft">
                  {o.label}{o.detail && <span className="block text-xs text-gray-500">{o.detail}</span>}
                </button>
              ))}
              {s.ask.skip && <button onClick={() => turn({ choice: { field: s.ask!.field, value: "", kind: "skip" } }, s.ask!.skip!)} className="rounded-lg px-3.5 py-2 text-sm font-medium text-brand transition-colors hover:bg-brand-soft">{s.ask.skip}</button>}
            </div>
          )}

          <form onSubmit={e => { e.preventDefault(); send(); }} className="rounded-xl border border-gray-300 bg-white focus-within:border-brand focus-within:ring-1 focus-within:ring-brand">
            <label htmlFor="say" className="sr-only">{s.ask?.text ?? "What do you need?"}</label>
            <textarea id="say" ref={box} autoFocus rows={begun ? 2 : 4} maxLength={4000} value={text} onChange={e => setText(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
              placeholder={s.ask?.placeholder ?? (begun ? "Change anything, for example: make it 12, and add 12 mice" : EXAMPLES[0])}
              className="block w-full resize-none bg-transparent px-4 pt-3 text-[15px] leading-relaxed text-gray-900 outline-none placeholder:text-gray-400" />
            <div className="flex justify-end p-2"><button type="submit" disabled={!text.trim() || !!busy} aria-label="Send" className="flex size-9 items-center justify-center rounded-lg bg-brand text-white transition-colors hover:bg-brand-hover disabled:opacity-40"><ArrowUp className="size-4" strokeWidth={2.5} /></button></div>
          </form>
          <Err>{error}</Err>
          {failed && !busy && <button onClick={() => turn(failed.body, failed.shown)} className={`${textButton} mt-2 self-start`}>Try again</button>}

          {!begun && (
            <div className="mt-6">
              <p className="text-sm text-gray-500">For example</p>
              <ul className="mt-2 space-y-1.5">{EXAMPLES.map(x => <li key={x}><button onClick={() => { setText(x); box.current?.focus(); }} className="text-left text-sm text-brand underline-offset-2 hover:underline">{x}</button></li>)}</ul>
            </div>
          )}
          <div ref={end} />
        </section>

        {d && d.lines.length > 0 && <Summary d={d} s={s} busy={busy} change={change} submit={submit} />}
      </div>
    </div>
  );
}

function Summary({ d, s, busy, change, submit }: { d: Draft; s: State; busy: "thinking" | "submitting" | null; change: (field: string, what: string) => void; submit: () => void }) {
  const total = draftTotal(d), open = d.lines.some(l => l.unitPrice == null);
  const supplier = d.supplier?.kind === "find" ? "We'll find one" : d.supplier?.name ?? ([...new Set(d.lines.flatMap(l => (l.supplierName ? [l.supplierName] : [])))].join(", ") || null);
  const rows: [string, string, string | null, string?][] = [
    ["supplier", "Supplier", supplier, d.supplier?.kind === "new" ? `New${d.supplier.email ? `, ${d.supplier.email}` : ""}` : d.supplier?.kind === "file" && d.supplier.pending ? "Still being set up" : undefined],
    ["category", "Category", d.category],
    ["date", "Needed by", d.requiredDate ? day(new Date(d.requiredDate)) : d.skipped.includes("date") ? "No fixed date" : null],
    ["delivery", "Deliver to", d.deliveryLocation], ["costCenter", "Cost centre", d.costCenter],
    ...(s.codes ?? []).map((c): [string, string, string | null, string?] => [c.field, c.label, c.value, c.code]), ["reason", "What it's for", d.reason],
  ];
  return (
    <aside aria-label="Your request" className="h-fit rounded-xl border border-gray-200 bg-white lg:sticky lg:top-6">
      <div className="px-5 pt-5">
        <h2 className="break-words text-base font-semibold text-gray-900">{d.title}</h2>
        <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
          {d.lines.map((l, i) => (
            <li key={i} className="flex gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-medium text-gray-900">{l.description}</p>
                <p className="mt-0.5 text-sm text-gray-500">
                  <button disabled={!!busy} onClick={() => change(`quantity:${i}`, `Change how many: ${l.description}`)} className="underline-offset-2 hover:text-brand hover:underline">{l.fixed ? "Fixed price" : l.quantity == null ? "How many?" : `${l.quantity}${l.unit ? ` ${l.unit}` : ""}`}</button>
                  {!l.fixed && " × "}{l.fixed && ", "}
                  <button disabled={!!busy} onClick={() => change(`price:${i}`, `Change the price: ${l.description}`)} className="underline-offset-2 hover:text-brand hover:underline">{l.unitPrice == null ? "price not known" : money(l.unitPrice, d.currency)}</button>
                </p>
              </div>
              {l.unitPrice != null && l.quantity != null && <p className="shrink-0 text-sm font-medium text-gray-900">{money(l.quantity * l.unitPrice, d.currency)}</p>}
              {d.lines.length > 1 && <button disabled={!!busy} onClick={() => change(`remove:${i}`, `Remove ${l.description}`)} aria-label={`Remove ${l.description}`} className="h-fit shrink-0 rounded p-0.5 text-gray-400 hover:text-red-700"><X className="size-4" /></button>}
            </li>
          ))}
        </ul>
        <p className="mt-3 flex justify-between text-sm font-semibold text-gray-900"><span>{open ? "Total so far" : "Total"}</span><span>{money(total, d.currency)}</span></p>
        <dl className="mt-4 space-y-2.5 pb-5">
          {rows.filter(([, , v]) => v).map(([field, label, v, note]) => (
            <div key={field} className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] gap-x-3 text-sm">
              <dt className="text-gray-500">{label}</dt>
              <dd className="break-words text-gray-900">{v}{note && <span className="block text-gray-500">{note}</span>}</dd>
              <dd><button disabled={!!busy} onClick={() => change(field, `Change: ${label.toLowerCase()}`)} aria-label={`Change ${label.toLowerCase()}`} className={textButton}>Change</button></dd>
            </div>
          ))}
        </dl>
      </div>
      {s.preview && (
        <div className="border-t border-gray-200 px-5 py-5">
          {(s.preview.duplicate || s.preview.warnings.length > 0) && (
            <ul className="mb-4 space-y-2">
              {s.preview.duplicate && <Warn>You already asked for this in the last week, in <Link href={`/dashboard/requisitions/${s.preview.duplicate.id}`} target="_blank" className="font-medium text-brand underline underline-offset-2">{s.preview.duplicate.number}</Link>.</Warn>}
              {s.preview.warnings.map(w => <Warn key={w}>{w}</Warn>)}
            </ul>
          )}
          <NextSteps preview={s.preview} />
          <button onClick={submit} disabled={!!busy} className={`${primary} mt-5 w-full`}>{busy === "submitting" ? "Submitting…" : "Submit request"}</button>
        </div>
      )}
      {s.stop && <div className="border-t border-gray-200 px-5 py-5"><Warn as="p">{s.stop}</Warn><button disabled className={`${secondary} mt-4 w-full`}>Submit request</button></div>}
    </aside>
  );
}

export function Warn({ children, as: Tag = "li" }: { children: React.ReactNode; as?: "li" | "p" }) {
  return <Tag className="flex gap-2.5 text-sm text-gray-900"><AlertTriangle aria-label="Warning" className="mt-0.5 size-4 shrink-0 text-amber-600" /><span className="min-w-0">{children}</span></Tag>;
}

/** What will happen once it's submitted, worked out by the server from this workspace's own rules. */
export function NextSteps({ preview }: { preview: Preview }) {
  return (
    <>
      <h3 className="text-sm font-semibold text-gray-900">After you submit</h3>
      <ol className="mt-3 space-y-3">
        {preview.steps.map((x, i) => (
          <li key={i} className="flex gap-3 text-sm">
            <span aria-hidden="true" className="mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand">{i + 1}</span>
            <div className="min-w-0"><p className="font-medium text-gray-900">{x.title}</p>{x.detail && <p className="text-gray-500">{x.detail}</p>}</div>
          </li>
        ))}
      </ol>
      {preview.notes.map(n => <p key={n} className="mt-3 text-sm text-gray-500">{n}</p>)}
    </>
  );
}
