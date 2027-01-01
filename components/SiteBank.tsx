"use client";

import { useState } from "react";
import { BankFields, BankLines } from "@/components/BankFields";
import { AskReason, Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { useAction } from "@/components/useAction";
import { request } from "@/lib/request";
import type { BankForm } from "@/lib/site-bank";

export type SitePay = {
  /** The supplier's own account, for a site that isn't paid itself. */ main: string | null;
  own: boolean; now: { text: string; since: string } | null;
  waiting: { id: string; text: string; by: string; when: string; how: string | null; mine: boolean; /** Why you can't approve it. */ no: string | null; /** Whoever can, when you can't. */ others: string } | null;
  /** The contact email changed not long ago, which is when to be careful. */ moved: string | null;
  country: string; /** Still being approved as a supplier, which covers this too. */ pending: boolean; usable: boolean;
};
type Full = { now: [string, string][] | null; waiting: { lines: [string, string][]; also: string[] } | null };

/** Where one site's money goes, and the steps to change it: one person enters an account and another approves it. */
export function SiteBank({ url, name, pay }: { url: string; name: string; pay: SitePay }) {
  const { run, error, busy } = useAction(), [open, setOpen] = useState(false), [told, setTold] = useState<string | null>(null);
  const [full, setFull] = useState<(Full & { of: string }) | null>(null), [failed, setFailed] = useState<string | null>(null), [opening, setOpening] = useState(false);
  const w = pay.waiting, of = `${w?.id}/${pay.now?.text}`, shown = full?.of === of ? full : null;
  const show = async () => {
    setOpening(true); setFailed(null);
    try { const res = await request(url), j = await res.json().catch(() => null); if (res.ok) setFull({ ...j, of }); else setFailed(j?.error ?? "The details didn't load. Please try again."); }
    catch { setFailed("Couldn't reach the server. Check your connection and try again."); }
    finally { setOpening(false); }
  };
  if (!pay.own) return <p className="mt-0.5 break-words text-gray-600">{pay.main ? `Paid into the supplier's account: ${pay.main}` : "Paid into the supplier's account, which isn't on file yet"}</p>;
  return (
    <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
      <p className="text-gray-600">Paid into its own account</p>
      {pay.now ? <p className="mt-0.5 break-words font-medium text-gray-900">{pay.now.text} <span className="font-normal text-gray-500">{pay.now.since}</span></p> : <p className="mt-0.5 text-amber-900">{w ? "None approved yet, so its invoices are on hold." : "There isn't one yet, so its invoices are on hold."}</p>}
      {shown?.now && <BankLines lines={shown.now} />}
      {w && (
        <div className="mt-3 border-t border-gray-200 pt-3">
          <p className="break-words font-medium text-gray-900">{w.text} <span className="font-normal text-amber-900">is waiting for approval</span></p>
          <p className="mt-0.5 break-words text-gray-600">Entered by {w.by} {w.when}.{w.how && ` How they got it: ${w.how}`}</p>
          {w.no && <p className="mt-1 break-words text-gray-600">{w.no}. {w.others}.</p>}
          {shown?.waiting && (
            <>
              <BankLines lines={shown.waiting.lines} />
              {shown.waiting.also.length > 0 && <p className="mt-3 break-words font-medium text-red-700">{shown.waiting.also.join(", ")} {shown.waiting.also.length === 1 ? "has" : "have"} the same account on file. Find out why before you approve it.</p>}
              {pay.moved && <p className="mt-3 break-words text-amber-900">{pay.moved}</p>}
              {!w.no && <p className="mt-3 max-w-[60ch] text-gray-700">Phone the supplier on a number you already know, not one that came with these details, and have them read the account back to you.{pay.pending && " Approving the supplier approves this too."}</p>}
            </>
          )}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        {w && !w.no && shown?.waiting && <button disabled={busy} onClick={() => run("approve", { url, method: "PATCH", body: { accountId: w.id, decision: "approve" } })} className={primary}>{busy ? "Saving…" : "It's right, approve it"}</button>}
        {!shown && (pay.now || w) && <button disabled={opening} onClick={show} className={w && !w.no ? secondary : textButton}>{opening ? "Opening…" : w && !w.no ? "Check and approve" : "Show all of it"}<span className="sr-only"> for {name}</span></button>}
        {w && !w.mine && <AskReason link red label="Refuse" title="Refuse this account?" note={`${name} ${pay.now ? "carries on being paid into the one before" : "stays on hold until another is approved"}. Whoever entered it is told why.`} submit="Refuse it" call={{ url, method: "PATCH", body: { accountId: w.id, decision: "refuse" } }} />}
        {w?.mine && <button disabled={busy} onClick={() => run("withdraw", { url, method: "PATCH", body: { accountId: w.id, decision: "withdraw" } })} className={`${textButton} !text-gray-500`}>Take it back</button>}
        {!open && pay.usable && (!w || w.mine) && <button onClick={() => { setOpen(true); setTold(null); }} className={w || pay.now ? textButton : secondary}>{w ? "Correct it" : pay.now ? "Change the account" : "Enter its account"}<span className="sr-only"> for {name}</span></button>}
      </div>
      {open && <Enter url={url} name={name} country={pay.country} pending={pay.pending} done={t => { setOpen(false); setTold(t); }} />}
      {told && <p role="status" className="mt-3 text-gray-700">{told}</p>}
      <Err>{error ?? failed}</Err>
    </div>
  );
}

function Enter({ url, name, country, pending, done }: { url: string; name: string; country: string; pending: boolean; done: (told: string | null) => void }) {
  const { run, error, busy } = useAction(), [bank, setBank] = useState<BankForm>({ country }), [how, setHow] = useState("");
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run("enter", { url, body: { bank, how } }) as { asked?: string[]; nobody?: boolean } | null;
    if (r) done(pending ? "Saved. It's approved together with the supplier, by someone other than you." : r.asked?.length ? `Saved. ${r.asked.join(" and ")} ${r.asked.length === 1 ? "has" : "have"} been asked to approve it.` : r.nobody ? "Saved, but nobody else here can approve it yet. An Admin can add someone to Procurement." : "Saved, but the email asking a colleague to approve it didn't go out, so tell them yourself.");
  };
  return (
    <form onSubmit={send} className="mt-4 rounded-xl border border-brand/25 bg-white p-5">
      <h3 className="text-base font-semibold text-gray-900">The account for {name}</h3>
      <p className="mb-4 mt-1 max-w-[62ch] text-gray-600">Nothing is paid into it until someone else approves it.{!pending && " The supplier is told that it was entered, in case it wasn't them who asked."}</p>
      <BankFields value={bank} onChange={setBank} />
      <div className="mt-4"><Field label="How were you given this account?"><input value={how} maxLength={300} placeholder="Letter from their finance team, 2 January" onChange={e => setHow(e.target.value)} className={`${field} placeholder:text-gray-400`} /></Field></div>
      <Err>{error}</Err>
      <div className="mt-5 flex gap-2.5"><button disabled={busy} className={primary}>{busy ? "Saving…" : "Send for approval"}</button><button type="button" disabled={busy} onClick={() => done(null)} className={secondary}>Cancel</button></div>
    </form>
  );
}
