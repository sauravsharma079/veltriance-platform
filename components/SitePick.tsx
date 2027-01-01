"use client";

import { useState } from "react";
import { Err, Field, field, primary, secondary, textButton } from "@/components/FormParts";
import { useAction } from "@/components/useAction";
import { placeText, suggestSite, type SiteChoice } from "@/lib/supplier-sites";

/**
 * Which of a supplier's sites an order goes to. An empty value follows the suggestion, which moves with the delivery address;
 * once someone picks a site it stays. With `follow` off, nothing counts as chosen until someone does.
 */
export function SitePick({ choice, value, onChange, deliverTo, follow = true, label = "Which of their sites?" }: { choice: SiteChoice; value: string; onChange: (id: string) => void; deliverTo?: string | null; follow?: boolean; label?: string }) {
  const s = suggestSite(choice.sites, { deliverTo, past: choice.past }), known = choice.sites.some(x => x.id === value), at = known ? value : follow ? s?.site.id ?? "" : "";
  const where = (x: SiteChoice["sites"][number]) => { const p = placeText({ ...x, country: null }) || placeText(x); return p && !x.name.toLowerCase().includes(p.toLowerCase()) ? `${x.name} (${p})` : x.name; };
  return (
    <div className="min-w-0">
      <Field label={label}><select value={at} onChange={e => onChange(e.target.value)} className={field}>{!at && <option value="" disabled>Choose a site</option>}{choice.sites.map(x => <option key={x.id} value={x.id}>{where(x)}</option>)}</select></Field>
      {s && choice.sites.length > 1 && (s.why || s.site.id === at) && <p className="mt-1.5 text-sm text-gray-500">{s.site.id === at ? (s.why ? `Suggested, because ${s.why}.` : "The usual one, unless you choose another.") : <>{s.site.name} is suggested, because {s.why}. <button type="button" onClick={() => onChange(s.site.id)} className={textButton}>Use it</button></>}</p>}
    </div>
  );
}

/** On a request that hasn't become an order yet: where it will be ordered from, and a way to change that. */
export function RequestSite({ requestId, supplier, from, choice, deliverTo, items }: { requestId: string; supplier: { id: string; name: string }; from: string | null; choice: SiteChoice; deliverTo: string | null; items: string }) {
  const { run, error, busy } = useAction(), [open, setOpen] = useState(false), [to, setTo] = useState(from ?? "");
  const now = choice.sites.find(s => s.id === from);
  if (!open) return <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3 text-sm"><span className="min-w-0"><span className="font-medium text-gray-900">{supplier.name}, {now?.name ?? "site not chosen"}</span><span className="block break-words text-gray-500">{[now && placeText(now), items].filter(Boolean).join(" · ")}</span></span><button onClick={() => { setTo(from ?? ""); setOpen(true); }} className={textButton}>Change<span className="sr-only"> the site for {items}</span></button></div>;
  return (
    <div className="py-4">
      <div className="max-w-md"><SitePick choice={choice} value={to} onChange={setTo} deliverTo={deliverTo} follow={false} label={`Which ${supplier.name} site?`} /></div>
      <Err>{error}</Err>
      <div className="mt-4 flex gap-2.5"><button disabled={busy || !to || to === from} onClick={async () => { if (await run("site", { url: `/api/requisitions/${requestId}/site`, method: "PATCH", body: { supplierId: supplier.id, from, siteId: to } })) setOpen(false); }} className={primary}>{busy ? "Saving…" : "Save"}</button><button disabled={busy} onClick={() => setOpen(false)} className={secondary}>Cancel</button></div>
    </div>
  );
}
