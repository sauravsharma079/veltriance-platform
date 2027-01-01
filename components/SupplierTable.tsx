import type { ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, Check, Circle, Clock } from "lucide-react";
import { RiskPill, SupplierStatusPill, TonePill } from "@/components/StatusPill";
import { money, moneyShort } from "@/lib/format";
import type { Next } from "@/lib/supplier-next";
import type { Share, Sight, Sum, SupplierRow } from "@/lib/supplier-table";

export const th = "whitespace-nowrap px-5 py-2.5 text-left text-xs font-medium text-gray-500", td = "px-5 py-3 align-top text-sm text-gray-700";
export const Spend = ({ sums }: { sums: Sum[] }) => sums.length === 0 ? <span className="text-gray-500">None yet</span> : <>{sums.map(s => <span key={s.currency} className="block whitespace-nowrap font-medium text-gray-900">{money(s.amount, s.currency)}</span>)}</>;
export const Risks = ({ open }: { open: number }) => <TonePill label={`${open} open`} tone={open > 0 ? "waiting" : "good"} />;
const percent = (part: number, whole: number) => { const p = (part / whole) * 100; return p < 1 ? "under 1%" : `${Math.round(p)}%`; };

const MARK = { bad: [AlertTriangle, "text-red-700"], waiting: [Clock, "text-amber-700"], good: [Check, "text-good"], quiet: [Circle, "text-gray-400"] } as const;
function WhatsNext({ next }: { next: Next[] }) {
  const [first, ...more] = next, [Icon, tint] = MARK[first.tone];
  return <span className="flex gap-2"><Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${tint}`} /><span className="min-w-0"><span className={`block ${first.act ? "font-medium text-gray-900" : "text-gray-600"}`}>{first.text}</span>{more.length > 0 && <span className="block text-xs text-gray-500" title={more.map(m => m.text).join(". ")}>{more.length === 1 ? more[0].text : `And ${more.length} more things`}</span>}</span></span>;
}

/** One supplier a row, led by what has to happen next. The whole row opens it. */
export function SupplierTable({ rows, sight, share, spendHead }: { rows: SupplierRow[]; sight: Sight; share?: Share | null; spendHead?: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
      <table className="w-full border-collapse">
        <thead><tr className="border-b border-gray-200">
          <th scope="col" className={th}>Supplier</th>{sight.next ? <th scope="col" className={`${th} hidden sm:table-cell`}>What&apos;s next</th> : <th scope="col" className={th}>Status</th>}
          {sight.risks && <th scope="col" className={`${th} hidden md:table-cell`}>Risk rating</th>}{sight.spend && <th scope="col" className={`${th} hidden md:table-cell`}>{spendHead ?? "Total spend"}</th>}<th scope="col" className={`${th} hidden lg:table-cell`}>Looked after by</th><th scope="col" className={`${th} hidden xl:table-cell`}>Tags</th>
        </tr></thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map(s => { const main = share && s.spend.find(x => x.currency === share.currency); return (
            <tr key={s.id} className="relative transition-colors hover:bg-brand-soft">
              <td className={`${td} min-w-40 max-w-80`}>
                <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><Link href={`/dashboard/suppliers/${s.id}`} className="max-w-full truncate font-medium text-gray-900 outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand">{s.name}</Link>{sight.next && s.status !== "ACTIVE" && <SupplierStatusPill status={s.status} />}{sight.risks && <span className="md:hidden"><RiskPill level={s.riskLevel} /></span>}{s.preferred && <span className="text-xs text-good">Preferred</span>}</span>
                <span className="mt-0.5 block truncate text-xs text-gray-500">{[...new Set([s.category, s.costCenter, s.code].filter(Boolean))].join(", ")}</span>
                {s.checked && <span className="block text-xs text-gray-500 md:hidden">Risk: {s.checked}</span>}
                {sight.next && <span className="mt-2 block sm:hidden"><WhatsNext next={s.next} /></span>}
              </td>
              <td className={`${td} min-w-40 ${sight.next ? "hidden sm:table-cell" : ""}`}>{sight.next ? <WhatsNext next={s.next} /> : <SupplierStatusPill status={s.status} />}</td>
              {sight.risks && <td className={`${td} hidden whitespace-nowrap md:table-cell`}><RiskPill level={s.riskLevel} />{s.checked && <span className="mt-1 block text-xs text-gray-500">{s.checked}</span>}</td>}
              {sight.spend && <td className={`${td} hidden w-64 md:table-cell`}><span className="flex items-baseline justify-between gap-3"><span><Spend sums={s.spend} /></span>{main && <span className="text-xs text-gray-500">{percent(main.amount, share.total)}</span>}</span>{main && <span aria-hidden="true" className="mt-1.5 block h-1 rounded-full bg-gray-100"><span className="block h-1 rounded-full bg-brand-light" style={{ width: `${Math.max(2, (main.amount / share.most) * 100)}%` }} /></span>}</td>}
              <td className={`${td} hidden whitespace-nowrap lg:table-cell`}>{s.assignedUser?.name ?? <span className="text-gray-500">Nobody yet</span>}</td>
              <td className={`${td} hidden max-w-60 xl:table-cell`}>{s.tags.length > 0 && <span title={s.tags.join(", ")}>{s.tags.slice(0, 3).join(", ")}{s.tags.length > 3 && ` and ${s.tags.length - 3} more`}</span>}</td>
            </tr>
          ); })}
        </tbody>
      </table>
    </div>
  );
}

/** Where the money goes: one bar, cut by supplier. */
export function SpendShare({ share }: { share: Share }) {
  const first = share.parts[0], lead = first.id && share.suppliers > 1 && first.amount / share.total >= 0.4;
  return (
    <section aria-labelledby="share" className="rounded-xl border border-gray-200 bg-white px-5 py-4">
      <h2 id="share" className="text-base font-semibold text-gray-900">{moneyShort(share.total, share.currency)} ordered from {share.suppliers === 1 ? "one supplier" : `${share.suppliers} suppliers`}</h2>
      {lead && <p className="mt-0.5 text-sm text-gray-600">{percent(first.amount, share.total)} of it goes to {first.name}, so it&apos;s worth having someone else who could step in.</p>}
      <ul className="mt-4 flex gap-0.5">
        {share.parts.map(p => { const body = <><span aria-hidden="true" className={`block h-2.5 rounded-sm transition-colors ${p.id ? "bg-brand-light group-hover:bg-brand" : "bg-gray-300"}`} /><span className="mt-2 block truncate pr-2 text-sm font-medium text-gray-900 group-hover:text-brand">{p.name}</span><span className="block truncate pr-2 text-xs text-gray-500">{moneyShort(p.amount, share.currency)}, {percent(p.amount, share.total)}</span></>;
          return <li key={p.id ?? "others"} title={`${p.name}: ${money(p.amount, share.currency)}`} className="min-w-0" style={{ flex: `${p.amount / share.total} 1 0%` }}>{p.id ? <Link href={`/dashboard/suppliers/${p.id}`} className="group block rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">{body}</Link> : body}</li>; })}
      </ul>
      {share.others && <p className="mt-3 text-xs text-gray-500">Only orders in {share.currency}. Other currencies aren&apos;t added in.</p>}
    </section>
  );
}
