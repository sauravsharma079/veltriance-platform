"use client";

import { useEffect, useMemo, useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { useAction } from "@/components/useAction";
import { centreOf, codesOf, codeString, plainLabel, suggested, workOut, type CodeChart, type Codes, type Coding, type WorkedOut } from "@/lib/account-codes";
import { request } from "@/lib/request";

/** What a person chose themselves. */
export type Chosen = { chartId: string | null; codes: Codes };
export const nothingChosen: Chosen = { chartId: null, codes: {} };

/** First the chart of accounts, then a code for each part of it. Nothing is chosen for anyone: the usual account is only listed first. */
export function CodeFields({ charts, value, chosen, onChange, about }: { charts: CodeChart[]; value: WorkedOut; chosen: Chosen; onChange: (c: Chosen) => void; /** To list the account this category usually goes to first. */ about?: { category: string; usual: Coding | null } }) {
  const { chart, codes } = value, must = charts.some(c => c.parts.some(p => p.needed));
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={`Chart of accounts${must ? "" : " (optional)"}`} wide><select value={chart?.id ?? ""} onChange={e => onChange({ chartId: e.target.value, codes: {} })} className={field}><option value="" disabled={must}>{must ? "Choose one" : "Not set"}</option>{charts.map(c => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}</select></Field>
      {chart?.parts.filter(p => p.options.length > 0).map(p => {
        const usual = about && p.options.find(o => o.code === suggested(chart, p, about)), rest = p.options.filter(o => o !== usual), row = (o: (typeof p.options)[number]) => <option key={o.code} value={o.code}>{o.code}, {plainLabel(o)}</option>;
        return (
          <Field key={p.position} label={`${p.name}${p.needed ? "" : " (optional)"}`}>
            <select value={codes[String(p.position)] ?? ""} onChange={e => onChange({ chartId: chart.id, codes: { ...(chosen.chartId === null || chosen.chartId === chart.id ? chosen.codes : {}), [String(p.position)]: e.target.value } })} className={field}>
              <option value="">{p.needed ? "Choose one" : "Not set"}</option>
              {usual ? <><optgroup label={`Usual for ${about.category}`}>{row(usual)}</optgroup>{rest.length > 0 && <optgroup label="All the others">{rest.map(row)}</optgroup>}</> : rest.map(row)}
            </select>
          </Field>
        );
      })}
      {!chart && must && <p className="text-sm text-gray-600 sm:col-span-2">Choose the chart of accounts first. Its codes appear here.</p>}
    </div>
  );
}

/** Loads what can be chosen and keeps what was. */
export function useAccountCode(about: { category: string; costCentre: string; currency: string }) {
  const [loaded, setLoaded] = useState<{ charts: CodeChart[]; usual: Coding | null } | null>(null), [broken, setBroken] = useState(false);
  const [chosen, setChosen] = useState<Chosen>(nothingChosen);
  const { category, costCentre, currency } = about;
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => request(`/api/coa?category=${encodeURIComponent(category)}`).then(async r => { const d = await r.json().catch(() => null); if (!current) return; setBroken(!r.ok || !d); if (r.ok && d) setLoaded(d); }).catch(() => current && setBroken(true)), 250);
    return () => { current = false; clearTimeout(wait); };
  }, [category]);
  const charts = useMemo(() => loaded?.charts ?? [], [loaded]), usual = loaded?.usual ?? null;
  const work = useMemo(() => (c: Chosen) => workOut(charts, { ...c, ask: true, costCentre, category, currency }), [charts, costCentre, category, currency]);
  /** The cost centre in the code is the request's too, so budgets count it. */
  const pick = (c: Chosen, setCentre: (label: string) => void) => {
    setChosen(c);
    const centre = centreOf(work(c));
    if (centre !== undefined && (centre ?? "") !== costCentre) setCentre(centre ?? "");
  };
  const value = work(chosen);
  /** Whether who pays has to be asked on its own, because no chart of accounts asks it. */
  const asksCentre = broken || (!!loaded && (charts.length === 0 || (!!value.chart && centreOf(value) === undefined)));
  return { charts, broken, chosen, setChosen, pick, value, work, asksCentre, about: { category, usual } };
}
/** The code of a request made earlier: one for all of it, and the items that had their own. */
export function codesFrom(r: { chartOfAccountId?: string | null; glCoding?: unknown }, lines: { glCoaId?: string | null; glCoding?: unknown }[]): { whole: Chosen; own: (Chosen | null)[] } {
  const all = [{ glCoaId: r.chartOfAccountId, glCoding: r.glCoding }, ...lines].map(l => ({ chartId: l.glCoaId ?? null, codes: codesOf(l) })), whole = all[0].codes ? all[0] : all.find(x => x.codes) ?? all[0];
  return { whole: { chartId: whole.codes ? whole.chartId : null, codes: whole.codes ?? {} }, own: all.slice(1).map(x => (x.codes && codeString(x.codes) !== codeString(whole.codes) ? { chartId: x.chartId, codes: x.codes } : null)) };
}

/** The code as it's sent: what's on screen, with parts left empty marked as such so nothing is filled in unseen. */
export const sentCode = (w: WorkedOut): { chartOfAccountId: string; glCoding: Codes } | null => (w.chart ? { chartOfAccountId: w.chart.id, glCoding: Object.fromEntries(w.chart.parts.map(p => [String(p.position), w.codes[String(p.position)] ?? ""])) } : null);

/** One item's own code, for the few that aren't booked with the rest. */
export function ItemCode({ charts, whole, work, chosen, onChange, about }: { about?: { category: string; usual: Coding | null }; charts: CodeChart[]; whole: WorkedOut; work: (c: Chosen) => WorkedOut; chosen: Chosen | null; onChange: (c: Chosen | null) => void }) {
  if (charts.length === 0) return null;
  if (!chosen) return <button type="button" onClick={() => onChange({ chartId: whole.chart?.id ?? null, codes: whole.codes })} className={textButton}>Use a different account code for this item</button>;
  return (
    <div className="rounded-lg border border-gray-200 p-4">
      <div className="mb-3 flex flex-wrap justify-between gap-3"><p className="text-sm font-medium text-gray-900">Account code for this item</p><button type="button" onClick={() => onChange(null)} className={textButton}>Use the same as the rest</button></div>
      <CodeFields charts={charts} value={work(chosen)} chosen={chosen} onChange={onChange} about={about} />
    </div>
  );
}

type Item = { id: string; description: string; chartId: string | null; codes: Codes | null };
/** Lets Procurement put a code right. It opens in place. */
export function ChangeCode({ on, id, charts, items, follows }: { on: "request" | "order" | "invoice"; id: string; charts: CodeChart[]; items: Item[]; /** What else changes with it. */ follows: string | null }) {
  const { run, error, setError, busy } = useAction();
  const from = (i: Item | undefined): Chosen => { const c = charts.find(x => x.id === i?.chartId) ?? (charts.length === 1 ? charts[0] : null); return { chartId: c?.id ?? null, codes: Object.fromEntries((c?.parts ?? []).map(p => [String(p.position), c!.id === i?.chartId ? i.codes?.[String(p.position)] ?? "" : ""])) }; };
  const [open, setOpen] = useState(false), [line, setLine] = useState(""), [chosen, setChosen] = useState<Chosen>(nothingChosen);
  const has = items.some(i => codeString(i.codes)), value = workOut(charts, chosen);
  const start = (lineId: string) => { setLine(lineId); setChosen(from(items.find(i => i.id === lineId) ?? items.find(i => codeString(i.codes)) ?? items[0])); setError(null); };
  if (!open) return <button onClick={() => { start(""); setOpen(true); }} aria-label={has ? "Change the account code" : undefined} className={textButton}>{has ? "Change" : "Add an account code"}</button>;
  const save = async () => {
    if (!value.chart) return setError("Choose a chart of accounts");
    if (await run("code", { url: "/api/account-code", method: "PATCH", body: { on, id, lineId: line || null, chartId: value.chart.id, codes: value.codes } })) setOpen(false);
  };
  return (
    <div className="mt-3 w-full rounded-xl border border-brand/25 bg-white p-5">
      {items.length > 1 && <div className="mb-4"><Field label="Which items?"><select value={line} onChange={e => start(e.target.value)} className={field}><option value="">All {items.length} items</option>{items.map(i => <option key={i.id} value={i.id}>{i.description}</option>)}</select></Field></div>}
      <CodeFields charts={charts} value={value} chosen={chosen} onChange={c => { setChosen(c); setError(null); }} />
      {follows && <p className="mt-3 text-sm text-gray-600">{follows}</p>}
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy} onClick={save} className={primary}>{busy ? "Saving…" : "Save"}</button><button disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={secondary}>Cancel</button></div>
    </div>
  );
}
