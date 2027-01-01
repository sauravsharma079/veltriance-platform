import type { ReactNode } from "react";
import Link from "next/link";
import { RiskPill, SupplierStatusPill, TonePill } from "@/components/StatusPill";
import { ago, money } from "@/lib/format";
import type { Sight, Sum, SupplierRow } from "@/lib/supplier-table";

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join("");
export const th = "whitespace-nowrap px-4 py-2.5 text-left text-xs font-medium text-gray-500", td = "px-4 py-2.5 align-middle text-sm text-gray-700";
export const Spend = ({ sums }: { sums: Sum[] }) => sums.length === 0 ? <span className="text-gray-400">None yet</span> : <>{sums.map(s => <span key={s.currency} className="block whitespace-nowrap font-medium text-gray-900">{money(s.amount, s.currency)}</span>)}</>;
export const Risks = ({ open }: { open: number }) => <TonePill label={`${open} open`} tone={open > 0 ? "waiting" : "good"} />;
const Blank = () => <span aria-label="Not set" className="text-gray-400">–</span>;

/** One supplier a row. The whole row opens it. */
export function SupplierTable({ rows, sight, onboarding, spendHead }: { rows: SupplierRow[]; sight: Sight; onboarding: boolean; spendHead?: ReactNode }) {
  const note = (s: SupplierRow) => s.status !== "PENDING_APPROVAL" || !onboarding ? null : s.portalSubmittedAt ? `Finished ${ago(s.portalSubmittedAt)}` : s.portalInvitedAt ? `Invited ${ago(s.portalInvitedAt)}` : "Not invited yet";
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
      <table className="w-full border-collapse">
        <thead><tr className="border-b border-gray-200 bg-canvas">
          <th scope="col" className={th}>Supplier</th><th scope="col" className={th}>Status</th><th scope="col" className={`${th} hidden md:table-cell`}>Category</th><th scope="col" className={`${th} hidden xl:table-cell`}>Cost centre</th><th scope="col" className={`${th} hidden lg:table-cell`}>Tags</th>
          {sight.spend && <th scope="col" className={`${th} hidden !text-right sm:table-cell`}>{spendHead ?? "Total spend"}</th>}
          <th scope="col" className={`${th} hidden lg:table-cell`}>Owner</th>{sight.risks && <th scope="col" className={`${th} hidden sm:table-cell`}>Risks</th>}
        </tr></thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map(s => (
            <tr key={s.id} className="relative transition-colors hover:bg-brand-soft">
              <td className={`${td} min-w-44 max-w-72`}>
                <span className="flex items-center gap-3">
                  <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-tint text-xs font-semibold text-brand">{initials(s.name)}</span>
                  <span className="min-w-0">
                    <Link href={`/dashboard/suppliers/${s.id}`} className="block truncate font-medium text-gray-900 outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand">{s.name}</Link>
                    {(s.code || s.preferred) && <span className="block truncate text-xs text-gray-500">{s.code}{s.preferred && <span className={`text-good ${s.code ? "ml-2" : ""}`}>Preferred</span>}</span>}
                  </span>
                </span>
              </td>
              <td className={td}><SupplierStatusPill status={s.status} />{note(s) && <span className="mt-0.5 block whitespace-nowrap text-xs text-gray-500">{note(s)}</span>}</td>
              <td className={`${td} hidden md:table-cell`}>{s.category ?? <Blank />}</td>
              <td className={`${td} hidden xl:table-cell`}>{s.costCenter ?? <Blank />}</td>
              <td className={`${td} hidden lg:table-cell`}>{s.tags.length ? <span className="flex max-w-56 flex-wrap gap-1">{s.tags.slice(0, 3).map(t => <span key={t} className="max-w-full truncate rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-700">{t}</span>)}{s.tags.length > 3 && <span className="py-0.5 text-xs text-gray-500">+{s.tags.length - 3}</span>}</span> : <Blank />}</td>
              {sight.spend && <td className={`${td} hidden text-right sm:table-cell`}><Spend sums={s.spend} /></td>}
              <td className={`${td} hidden lg:table-cell`}>{s.assignedUser ? <span className="flex items-center gap-2 whitespace-nowrap"><span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-tint text-[0.625rem] font-semibold text-brand">{initials(s.assignedUser.name)}</span>{s.assignedUser.name}</span> : <Blank />}</td>
              {sight.risks && <td className={`${td} hidden sm:table-cell`}><span className="flex flex-wrap items-center gap-1.5"><Risks open={s.open} />{(s.riskLevel === "HIGH" || s.riskLevel === "CRITICAL") && <RiskPill level={s.riskLevel} />}</span></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
