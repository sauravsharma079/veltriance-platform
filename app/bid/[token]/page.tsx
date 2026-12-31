"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Decline, Field, Gone, Note, Shell, Waiting, field, primary } from "@/components/PublicPage";
import { When } from "@/components/When";
import { day, money } from "@/lib/format";
import { request } from "@/lib/request";
import { eventType } from "@/lib/sourcing-rules";

type Item = { id: string; sequence: number; description: string; quantity: number; unit: string | null; specification: string | null };
type Q = { id: string; text: string; required: boolean };
type Data = {
  organization: string;
  event: { title: string; eventNumber: string; type: string; description: string | null; category: string | null; currency: string; deadline: string | null; requiredDate: string | null; deliveryLocation: string | null; terms: string | null; questions: Q[]; items: Item[]; status: string };
  you: { name: string; status: string };
  bid: { revision: number; submittedAt: string; totalAmount: number; leadTimeDays: number | null; paymentTerms: string | null; validityDays: number | null; notes: string | null; answers: Record<string, string>; lines: { itemId: string; unitPrice: number }[] } | null;
  canBid: boolean; closedReason: string | null;
};

export default function BidPage() {
  const { token } = useParams<{ token: string }>();
  const [d, setD] = useState<Data | null>(null), [gone, setGone] = useState(false), [broken, setBroken] = useState(false), [busy, setBusy] = useState(false);
  const [prices, setPrices] = useState<Record<string, string>>({}), [answers, setAnswers] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState({ leadTimeDays: "", paymentTerms: "", validityDays: "", notes: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await request(`/api/public/sourcing/${token}`);
    if (!res.ok) { if (res.status < 500) setGone(true); else setBroken(true); return; }
    const data: Data = await res.json();
    setD(data);
    if (!data.bid) return;
    setPrices(Object.fromEntries(data.bid.lines.map(l => [l.itemId, String(l.unitPrice)])));
    setMeta({ leadTimeDays: data.bid.leadTimeDays?.toString() ?? "", paymentTerms: data.bid.paymentTerms ?? "", validityDays: data.bid.validityDays?.toString() ?? "", notes: data.bid.notes ?? "" });
    setAnswers(data.bid.answers ?? {});
  }, [token]);
  useEffect(() => { load(); }, [load]);

  async function post(payload: object, okText: string) {
    setBusy(true); setMsg(null);
    try {
      const res = await request(`/api/public/sourcing/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const r = await res.json().catch(() => null);
      if (!res.ok) return setMsg({ ok: false, text: r?.error ?? "That didn't go through. Please try again." });
      setMsg({ ok: true, text: okText }); await load(); window.scrollTo({ top: 0 });
    } catch { setMsg({ ok: false, text: "Couldn't reach the server. Check your connection and try again." }); }
    finally { setBusy(false); }
  }

  if (gone) return <Gone what="the request" />;
  if (!d) return <Waiting broken={broken} />;
  const { event: e } = d, off = !d.canBid;
  const line = (i: Item) => (Number(prices[i.id]) || 0) * i.quantity, total = e.items.reduce((s, i) => s + line(i), 0), left = e.items.filter(i => !(Number(prices[i.id]) > 0)).length;
  const submit = () => post({
    action: "submit_bid", lines: e.items.map(i => ({ itemId: i.id, unitPrice: Number(prices[i.id]) })), leadTimeDays: meta.leadTimeDays ? Number(meta.leadTimeDays) : null, paymentTerms: meta.paymentTerms.trim() || null,
    validityDays: meta.validityDays ? Number(meta.validityDays) : null, notes: meta.notes.trim() || null, answers,
  }, d.bid ? "Your new prices were sent." : "Thank you. Your quote was sent.");
  const set = (k: keyof typeof meta) => (ev: { target: { value: string } }) => setMeta({ ...meta, [k]: ev.target.value });
  const about = ([["Asking for", eventType(e.type)], ["Needed by", e.requiredDate && day(new Date(e.requiredDate))], ["Deliver to", e.deliveryLocation], ["Category", e.category]] as [string, string | null][]).filter(([, v]) => v);

  return (
    <Shell>
      <p className="text-sm text-gray-600">{d.organization}</p>
      <h1 className="mt-1 break-words text-2xl font-semibold text-gray-900">{e.title}</h1>
      <p className="mt-1 text-sm text-gray-500">{e.eventNumber}. {e.deadline && <>Quotes are due by <When at={e.deadline} />. </>}This link is for {d.you.name}.</p>

      {msg && <Note tone={msg.ok ? "good" : "bad"} live>{msg.text}</Note>}
      {d.you.status === "DECLINED" && <Note tone="note">You said you won&apos;t be quoting for this one.</Note>}
      {off && d.you.status !== "DECLINED" && <Note tone="hold">{d.closedReason}. {d.bid ? "The last quote you sent is below." : "Quotes can't be sent any more."}</Note>}
      {d.bid && <Note tone="note">We have your quote from <When at={d.bid.submittedAt} />.{off ? "" : " You can change it until it's due."}</Note>}

      <section className="mt-8">
        {e.description && <p className="max-w-[68ch] whitespace-pre-wrap break-words text-sm text-gray-900">{e.description}</p>}
        <dl className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">{about.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-gray-500">{k}</dt><dd className="mt-0.5 break-words text-sm text-gray-900">{v}</dd></div>)}</dl>
        {e.terms && <details className="mt-4 text-sm"><summary className="cursor-pointer font-medium text-brand">Their terms</summary><p className="mt-2 max-w-[68ch] whitespace-pre-wrap break-words text-gray-700">{e.terms}</p></details>}
      </section>

      <form onSubmit={ev => { ev.preventDefault(); submit(); }}>
        <h2 className="mt-10 text-base font-semibold text-gray-900">Your prices</h2>
        <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
          {e.items.map(i => (
            <li key={i.id} className="grid gap-x-6 gap-y-3 py-4 sm:grid-cols-[minmax(0,1fr)_11rem_8rem]">
              <div className="min-w-0 text-sm"><p className="break-words font-medium text-gray-900">{i.description}</p><p className="mt-0.5 text-gray-600">{i.quantity}{i.unit ? ` ${i.unit}` : ""}</p>{i.specification && <p className="mt-1 whitespace-pre-line break-words text-gray-500">{i.specification}</p>}</div>
              <Field label={`Price each (${e.currency})`}><input disabled={off} type="number" inputMode="decimal" min="0" step="any" value={prices[i.id] ?? ""} onChange={ev => setPrices({ ...prices, [i.id]: ev.target.value })} className={`${field} disabled:bg-gray-50`} /></Field>
              <p className="self-end text-sm text-gray-900 sm:pb-2 sm:text-right">{line(i) > 0 && money(line(i), e.currency)}</p>
            </li>
          ))}
        </ul>
        <p className="mt-3 flex justify-between text-base font-semibold text-gray-900"><span>Total</span><span>{money(total, e.currency)}</span></p>

        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          <Field label="Days to deliver"><input disabled={off} type="number" inputMode="numeric" min="0" step="1" value={meta.leadTimeDays} onChange={set("leadTimeDays")} className={field} /></Field>
          <Field label="Payment terms"><input disabled={off} maxLength={200} value={meta.paymentTerms} onChange={set("paymentTerms")} className={field} /></Field>
          <Field label="Days you'll hold this price"><input disabled={off} type="number" inputMode="numeric" min="1" step="1" value={meta.validityDays} onChange={set("validityDays")} className={field} /></Field>
        </div>
        {e.questions.length > 0 && <section className="mt-8 space-y-4"><h2 className="text-base font-semibold text-gray-900">A few questions</h2>{e.questions.map(q => <Field key={q.id} label={`${q.text}${q.required ? "" : " (optional)"}`}><textarea disabled={off} rows={2} maxLength={3000} value={answers[q.id] ?? ""} onChange={ev => setAnswers({ ...answers, [q.id]: ev.target.value })} className={field} /></Field>)}</section>}
        <div className="mt-6"><Field label="Anything else they should know (optional)"><textarea disabled={off} rows={3} maxLength={3000} value={meta.notes} onChange={set("notes")} className={field} /></Field></div>

        {d.canBid && (
          <div className="mt-6">
            {msg?.ok === false && <p className="mb-3 text-sm text-red-700">{msg.text}</p>}
            <div className="flex flex-wrap items-start gap-2.5">
              <button disabled={busy || left > 0} className={primary}>{busy ? "Sending…" : d.bid ? "Send new prices" : "Send my quote"}</button>
              {!d.bid && <Decline busy={busy} label="I won't be quoting" title="Not quoting for this one?" note={`${d.organization} is told, and you won't be able to quote later.`} question="Why? (optional)" onSend={reason => post({ action: "decline", ...(reason && { reason }) }, `Thank you for letting ${d.organization} know.`)} />}
            </div>
            {left > 0 && <p className="mt-3 text-sm text-gray-600">{left === e.items.length ? "Price every item to send your quote." : `${left} more item${left === 1 ? "" : "s"} to price.`}</p>}
          </div>
        )}
      </form>
    </Shell>
  );
}
