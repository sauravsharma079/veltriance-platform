import type { ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, Check, Circle, Clock } from "lucide-react";
import { RiskPill, SupplierStatusPill, TonePill } from "@/components/StatusPill";
import { Monogram } from "@/components/SupplierParts";
import { whole } from "@/lib/format";
import type { Next } from "@/lib/supplier-next";
import type { Share, Sight, Sum, SupplierRow } from "@/lib/supplier-table";

export const th = "whitespace-nowrap px-5 py-2.5 text-left text-xs font-medium text-gray-500", td = "px-5 py-3 align-top text-sm text-gray-700";
export const Spend = ({ sums }: { sums: Sum[] }) => sums.length === 0 ? <span className="text-gray-500">None yet</span> : <>{sums.map(s => <span key={s.currency} className="block whitespace-nowrap font-medium text-gray-900">{whole(s.amount, s.currency)}</span>)}</>;
export const Risks = ({ open }: { open: number }) => <TonePill label={`${open} open`} tone={open > 0 ? "waiting" : "good"} />;
export const percent = (part: number, whole: number) => { const p = (part / whole) * 100; return p < 1 ? "under 1%" : `${Math.round(p)}%`; };

const MARK = { bad: [AlertTriangle, "text-red-700"], waiting: [Clock, "text-amber-700"], good: [Check, "text-good"], quiet: [Circle, "text-gray-400"] } as const;
function WhatsNext({ next }: { next: Next[] }) {
  const [first, ...more] = next, [Icon, tint] = MARK[first.tone];
  return <span className="flex gap-2"><Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${tint}`} /><span className="min-w-0"><span className={`block ${first.act ? "font-medium text-gray-900" : "text-gray-600"}`}>{first.text}</span>{more.length > 0 && <span className="block text-xs text-gray-500" title={more.map(m => m.text).join(". ")}>{more.length === 1 ? more[0].text : `And ${more.length} more things`}</span>}</span></span>;
}

/** One supplier a row. The whole row opens it. On a phone, what matters most is under the name. */
export function SupplierTable({ rows, sight, share, spendHead }: { rows: SupplierRow[]; sight: Sight; share?: Share | null; spendHead?: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
      <table className="w-full border-collapse">
        <thead><tr className="border-b border-gray-200 bg-canvas">
          <th scope="col" className={th}>Supplier</th><th scope="col" className={`${th} ${sight.next ? "hidden sm:table-cell" : ""}`}>Status</th>
          {sight.risks && <th scope="col" className={`${th} hidden md:table-cell`}>Risk rating</th>}{sight.spend && <th scope="col" className={`${th} hidden !text-right md:table-cell`}>{spendHead ?? "Total ordered"}</th>}{sight.spend && <th scope="col" className={`${th} hidden !text-right xl:table-cell`}>Open orders</th>}
          {sight.next && <th scope="col" className={`${th} hidden lg:table-cell`}>What&apos;s next</th>}<th scope="col" className={`${th} hidden xl:table-cell`}>Looked after by</th>
        </tr></thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map(s => { const main = share && s.spend.find(x => x.currency === share.currency); return (
            <tr key={s.id} className="relative transition-colors hover:bg-brand-soft">
              <td className={`${td} min-w-56 max-w-96`}>
                <span className="flex gap-3"><Monogram name={s.name} /><span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><Link href={`/suppliers/${s.id}`} className="max-w-full truncate font-medium text-gray-900 outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand">{s.name}</Link>{s.preferred && <span className="text-xs text-good">Preferred</span>}</span>
                  <span className="mt-0.5 block truncate text-xs text-gray-500">{[s.code, s.category, [s.city, s.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}</span>
                  {s.tags.length > 0 && <span className="mt-1 hidden flex-wrap gap-1 md:flex" title={s.tags.join(", ")}>{s.tags.slice(0, 3).map(t => <span key={t} className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">{t}</span>)}{s.tags.length > 3 && <span className="py-0.5 text-xs text-gray-500">and {s.tags.length - 3} more</span>}</span>}
                  {sight.next && <span className="mt-2 flex flex-wrap items-center gap-1.5 sm:hidden"><SupplierStatusPill status={s.status} />{sight.risks && <RiskPill level={s.riskLevel} />}</span>}
                  {sight.risks && <span className="mt-1.5 hidden sm:block md:hidden"><RiskPill level={s.riskLevel} /></span>}
                  {s.checked && <span className="mt-1 block text-xs text-gray-500 md:hidden">Risk: {s.checked}</span>}
                  {sight.next && <span className="mt-2 block lg:hidden"><WhatsNext next={s.next} /></span>}
                </span></span>
              </td>
              <td className={`${td} ${sight.next ? "hidden sm:table-cell" : ""}`}><SupplierStatusPill status={s.status} /></td>
              {sight.risks && <td className={`${td} hidden whitespace-nowrap md:table-cell`}><RiskPill level={s.riskLevel} />{s.checked && <span className="mt-1 block text-xs text-gray-500">{s.checked}</span>}</td>}
              {sight.spend && <td className={`${td} hidden w-44 text-right md:table-cell`}><Spend sums={s.spend} />{main && <><span aria-hidden="true" className="ml-auto mt-1.5 block h-1 w-28 rounded-full bg-gray-100"><span className="ml-auto block h-1 rounded-full bg-brand-light" style={{ width: `${Math.max(2, (main.amount / share.most) * 100)}%` }} /></span><span className="mt-1 block text-xs text-gray-500">{percent(main.amount, share.total)} of the total</span></>}</td>}
              {sight.spend && <td className={`${td} hidden text-right xl:table-cell`}>{s.open || <span className="text-gray-400">None</span>}</td>}
              {sight.next && <td className={`${td} hidden min-w-48 lg:table-cell`}><WhatsNext next={s.next} /></td>}
              <td className={`${td} hidden whitespace-nowrap xl:table-cell`}>{s.assignedUser?.name ?? <span className="text-gray-500">Nobody yet</span>}{s.costCenter && <span className="block max-w-44 truncate text-xs text-gray-500" title={`Cost centre: ${s.costCenter}`}>{s.costCenter}</span>}</td>
            </tr>
          ); })}
        </tbody>
      </table>
    </div>
  );
}
