"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowUp, Plus } from "lucide-react";
import { Answer } from "@/components/Answer";
import { Err, primary, secondary, textButton } from "@/components/FormParts";
import { blankLine, LineFields, lineProblem, type LineText } from "@/components/LineFields";
import type { Found } from "@/lib/assistant/types";
import { day, money } from "@/lib/format";
import { asRequest, draftTotal, putLine, removeLine, type Ask, type Draft, type DraftLine } from "@/lib/intake/draft";
import { endFrom, howMuch, periodOf } from "@/lib/lines";
import type { CodeRow } from "@/lib/intake/assist";
import type { Preview } from "@/lib/intake/preview";
import { request } from "@/lib/request";

type Said = { who: "you" | "us"; text: string; /** A question answered on the way. */ answer?: Found };
type State = { draft: Draft | null; said: Said[]; ask: Ask | null; preview: Preview | null; stop: string | null; /** Missing on a draft kept from before. */ codes?: CodeRow[] };
type Body = { message?: string; choice?: { field: string; value: string; kind: "pick" | "skip" | "change" } };

const START: State = { draft: null, said: [], ask: null, preview: null, stop: null };
const EXAMPLES = ["10 laptops for the new design team, about 60,000 each, by the end of next month", "Office cleaning for six months from Sparkle Facilities", "4 air conditioners at 45,000 each, and their installation for a fixed price of 20,000"];
/** The form picks a half-written request up from here. */
export const HANDOVER = "intake-handover";

export function IntakeAssistant({ userId, say }: { userId: string; say?: string }) {
  const router = useRouter(), KEY = `intake:${userId}`;
  const [s, setS] = useState<State>(START);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"thinking" | "submitting" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ body: Body; shown: string; draft?: Draft } | null>(null);
  const state = useRef(s), box = useRef<HTMLTextAreaElement>(null), end = useRef<HTMLDivElement>(null), started = useRef(false);

  const keep = useCallback((next: State) => {
    state.current = next; setS(next);
    try { if (next.draft) sessionStorage.setItem(KEY, JSON.stringify(next)); else sessionStorage.removeItem(KEY); } catch { /* private window: it just isn't remembered */ }
  }, [KEY]);

  /** `draft` is sent when something was changed in place rather than said. */
  const turn = useCallback(async (body: Body, shown: string, draft?: Draft) => {
    const before = state.current;
    setBusy("thinking"); setError(null); setFailed(null); setText("");
    keep({ ...before, said: [...before.said, { who: "you", text: shown }] });
    const res = await request("/api/intake/assist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draft: draft ?? before.draft, asked: before.ask?.field ?? null, ...body }) });
    const r = await res.json().catch(() => null);
    setBusy(null);
    if (!res.ok || !r?.draft) { keep(before); setFailed({ body, shown, draft }); setError(r?.error ?? "That didn't go through. Please try again."); return; }
    if (r.answer) {
      const back: Said[] = r.draft.lines.length ? [{ who: "us", text: `Back to your request. ${r.ask?.text ?? r.stop ?? "Check it, then submit."}` }] : [];
      keep({ draft: r.draft.lines.length || before.draft ? r.draft : null, ask: r.draft.lines.length ? r.ask : null, preview: r.preview, stop: r.draft.lines.length ? r.stop : null, codes: r.codes, said: [...state.current.said, { who: "us", text: r.answer.text, answer: r.answer }, ...back] });
      box.current?.focus();
      return;
    }
    const words = [...r.notes, r.ask?.text ?? (r.stop ? r.stop : "That's everything. Check it, then submit.")];
    keep({ draft: r.draft, ask: r.ask, preview: r.preview, stop: r.stop, codes: r.codes, said: [...state.current.said, { who: "us", text: words.join(" ") }] });
    box.current?.focus();
  }, [keep]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (say?.trim()) { window.history.replaceState(null, "", "/intake"); turn({ message: say.trim() }, say.trim()); return; }
    try { const old = sessionStorage.getItem(KEY); if (old) { const x = JSON.parse(old) as State; if (x.draft) { state.current = x; setS(x); } } } catch { /* nothing kept, or not ours */ }
  }, [KEY, say, turn]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [s.said.length, busy]);

  const send = () => { const t = text.trim(); if (t && !busy) turn({ message: t }, t); };
  const pick = (value: string, label: string) => s.ask && turn({ choice: { field: s.ask.field, value, kind: "pick" } }, label);
  const change = (field: string, what: string) => turn({ choice: { field, value: "", kind: "change" } }, what);
  function restart() { keep(START); setError(null); setFailed(null); setText(""); box.current?.focus(); }
  function openForm() { try { if (s.draft) sessionStorage.setItem(HANDOVER, JSON.stringify(s.draft)); } catch { /* the form just starts empty */ } router.push(s.draft ? "/intake/form?from=assistant" : "/intake/form"); }
  async function submit() {
    if (!s.draft) return;
    setBusy("submitting"); setError(null);
    const res = await request("/api/intake/submit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(asRequest(s.draft)) });
    const r = await res.json().catch(() => null);
    if (!res.ok || !r?.requisition) { setBusy(null); setError(r?.error ?? "Your request couldn't be submitted. Please try again."); return; }
    try { sessionStorage.removeItem(KEY); } catch { /* as above */ }
    router.push(`/requisitions/${r.requisition.id}`);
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
                  {m.answer ? <div className="max-w-[60ch] rounded-xl border border-gray-200 bg-white px-4 py-3.5"><Answer a={m.answer} onAsk={i >= s.said.length - 2 && !busy ? q => turn({ message: q }, q) : undefined} /></div> : <p className={`max-w-[54ch] whitespace-pre-line break-words text-[15px] leading-relaxed ${m.who === "you" ? "rounded-2xl rounded-br-md bg-brand-soft px-4 py-2.5 text-gray-900" : i === s.said.length - 1 ? "font-medium text-gray-900" : "text-gray-600"}`}>{m.text}</p>}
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
              placeholder={s.ask?.placeholder ?? (begun ? "Change or add anything, for example: make it 12, and add setup for 5,000" : EXAMPLES[0])}
              className="block w-full resize-none bg-transparent px-4 pt-3 text-[15px] leading-relaxed text-gray-900 outline-none placeholder:text-gray-400" />
            <div className="flex justify-end p-2"><button type="submit" disabled={!text.trim() || !!busy} aria-label="Send" className="flex size-9 items-center justify-center rounded-lg bg-brand text-white transition-colors hover:bg-brand-hover disabled:opacity-40"><ArrowUp className="size-4" strokeWidth={2.5} /></button></div>
          </form>
          <Err>{error}</Err>
          {failed && !busy && <button onClick={() => turn(failed.body, failed.shown, failed.draft)} className={`${textButton} mt-2 self-start`}>Try again</button>}

          {!begun && (
            <div className="mt-6">
              <p className="text-sm text-gray-500">For example</p>
              <ul className="mt-2 space-y-1.5">{EXAMPLES.map(x => <li key={x}><button onClick={() => { setText(x); box.current?.focus(); }} className="text-left text-sm text-brand underline-offset-2 hover:underline">{x}</button></li>)}</ul>
            </div>
          )}
          <div ref={end} />
        </section>

        {d && d.lines.length > 0 && <Summary d={d} s={s} busy={busy} change={change} update={(draft, what) => turn({}, what, draft)} submit={submit} />}
      </div>
    </div>
  );
}

const asText = (l: DraftLine): LineText => ({ service: l.service, description: l.description, fixed: l.fixed, unit: l.unit ?? "", quantity: l.quantity == null ? "" : String(l.quantity), unitPrice: l.unitPrice == null ? "" : String(l.unitPrice), startDate: l.startDate ?? "", endDate: l.endDate ?? "", scope: l.scope ?? "" });

/** One item, filled in by hand: a new one, or one that needs putting right. */
function LineEditor({ line, busy, onSave, onCancel }: { line: DraftLine | null; busy: boolean; onSave: (l: DraftLine) => void; onCancel: () => void }) {
  const [v, setV] = useState(() => (line ? asText(line) : blankLine())), [error, setError] = useState<string | null>(null);
  function save() {
    const no = lineProblem(v);
    if (no) return setError(no);
    // An end that only followed from the start and the months follows from the new ones too. One somebody chose stays.
    const worked = line?.startDate && !line.fixed ? endFrom(new Date(line.startDate), line.quantity, line.unit)?.toISOString().slice(0, 10) : null, moved = !!worked && v.endDate === worked;
    onSave({ ...line, description: v.description.trim(), service: v.service, fixed: v.fixed, unit: v.unit.trim() || null, quantity: v.fixed ? 1 : Number(v.quantity), unitPrice: v.unitPrice === "" ? null : Number(v.unitPrice), startDate: v.startDate || null, endDate: (moved ? "" : v.endDate) || null, scope: v.scope.trim() || null });
  }
  return (
    <form onSubmit={e => { e.preventDefault(); save(); }}>
      <LineFields value={v} onChange={x => { setV(x); setError(null); }} autoFocus />
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button type="submit" disabled={busy} className={primary}>{line ? "Save" : "Add item"}</button><button type="button" disabled={busy} onClick={onCancel} className={secondary}>Cancel</button></div>
    </form>
  );
}

function Summary({ d, s, busy, change, update, submit }: { d: Draft; s: State; busy: "thinking" | "submitting" | null; change: (field: string, what: string) => void; /** Something changed in place. */ update: (d: Draft, what: string) => void; submit: () => void }) {
  /** Which item is open. One past the last is a new one. */
  const [editing, setEditing] = useState<number | null>(null);
  const save = (i: number, l: DraftLine) => { setEditing(null); update(putLine(d, i, l), `${i < d.lines.length ? "Change" : "Add"} ${l.description}`); };
  const total = draftTotal(d), open = d.lines.some(l => l.unitPrice == null);
  const supplier = d.supplier?.kind === "find" ? "We'll find one" : d.supplier?.name ?? ([...new Set(d.lines.flatMap(l => (l.supplierName ? [l.supplierName] : [])))].join(", ") || null);
  const main = d.supplier && d.supplier.kind !== "find" ? d.supplier.name : null, mixed = d.lines.length > 1 && d.lines.some(l => l.supplierName), services = d.lines.some(l => l.service);
  const rows: [string, string, string | null, string?][] = [
    ["supplier", "Supplier", mixed ? null : supplier, d.supplier?.kind === "new" ? `New${d.supplier.email ? `, ${d.supplier.email}` : ""}` : d.supplier?.kind === "file" && d.supplier.pending ? "Still being set up" : undefined],
    ["category", "Category", d.category],
    ["date", services && d.lines.some(l => !l.service) ? "Goods by" : "Needed by", d.requiredDate ? day(new Date(d.requiredDate)) : d.skipped.includes("date") ? "No fixed date" : null],
    ["delivery", d.lines.every(l => l.service) ? "Where" : "Deliver to", d.deliveryLocation],
    // Where it's booked: the chart of accounts, then its codes. The cost centre is one of them, unless the chart doesn't ask for it.
    ...(s.codes ?? []).map((c): [string, string, string | null, string?] => [c.field, c.label, c.value, c.code]),
    ["costCenter", "Cost centre", (s.codes ?? []).some(c => c.centre && c.code) ? null : d.costCenter], ["department", "Department", d.department ?? null], ["reason", "What it's for", d.reason],
  ];
  return (
    <aside aria-label="Your request" className="h-fit rounded-xl border border-gray-200 bg-white lg:sticky lg:top-6">
      <div className="px-5 pt-5">
        <h2 className="break-words text-base font-semibold text-gray-900">{d.title}</h2>
        <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
          {d.lines.map((l, i) => (editing === i ? <li key={i} className="py-4"><LineEditor line={l} busy={!!busy} onSave={x => save(i, x)} onCancel={() => setEditing(null)} /></li> : (
            <li key={i} className="py-3">
              <div className="flex justify-between gap-3">
                <p className="min-w-0 break-words text-sm font-medium text-gray-900">{l.description}</p>
                {l.unitPrice != null && l.quantity != null && <p className="shrink-0 text-sm font-medium text-gray-900">{money(l.quantity * l.unitPrice, d.currency)}</p>}
              </div>
              <p className="mt-0.5 text-sm text-gray-500">{l.service ? "Service" : "Goods"}, {l.fixed ? "fixed price" : l.quantity == null ? "quantity not known" : howMuch({ quantity: l.quantity, unit: l.unit })}{l.unitPrice == null ? ", price not known" : l.fixed ? "" : ` × ${money(l.unitPrice, d.currency)}`}</p>
              {periodOf(l) && <p className="mt-0.5 text-sm text-gray-500">{periodOf(l)}</p>}
              {l.scope && <p className="mt-0.5 line-clamp-3 whitespace-pre-line break-words text-sm text-gray-500">{l.scope}</p>}
              {mixed && <p className="mt-0.5 break-words text-sm text-gray-500">{l.supplierName ? `From ${l.supplierName}${l.supplierId ? "" : ", new"}` : supplier ? `From ${main ?? "a supplier we find"}` : "No supplier yet"}</p>}
              <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
                <button disabled={!!busy} onClick={() => setEditing(i)} aria-label={`Edit ${l.description}`} className={textButton}>Edit</button>
                {d.lines.length > 1 && <button disabled={!!busy} onClick={() => change(`lineSupplier:${i}`, `Choose who ${l.description} comes from`)} aria-label={`Change supplier of ${l.description}`} className={textButton}>Change supplier</button>}
                {d.lines.length > 1 && <button disabled={!!busy} onClick={() => update(removeLine(d, i), `Remove ${l.description}`)} aria-label={`Remove ${l.description}`} className={textButton}>Remove</button>}
              </div>
            </li>
          )))}
          {editing === d.lines.length && <li className="py-4"><LineEditor line={null} busy={!!busy} onSave={x => save(d.lines.length, x)} onCancel={() => setEditing(null)} /></li>}
        </ul>
        {editing === null && d.lines.length < 50 && <button disabled={!!busy} onClick={() => setEditing(d.lines.length)} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-brand underline-offset-2 hover:underline disabled:opacity-50"><Plus aria-hidden="true" className="size-4" />Add another item</button>}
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
              {s.preview.duplicate && <Warn>You already asked for this in the last week, in <Link href={`/requisitions/${s.preview.duplicate.id}`} target="_blank" className="font-medium text-brand underline underline-offset-2">{s.preview.duplicate.number}</Link>.</Warn>}
              {s.preview.warnings.map(w => <Warn key={w}>{w}</Warn>)}
            </ul>
          )}
          <NextSteps preview={s.preview} />
          <button onClick={submit} disabled={!!busy || editing !== null} className={`${primary} mt-5 w-full`}>{busy === "submitting" ? "Submitting…" : "Submit request"}</button>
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
