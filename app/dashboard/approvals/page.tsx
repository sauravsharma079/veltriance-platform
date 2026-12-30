import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { AwayCover } from "@/components/AwayCover";
import { Facts, Heading } from "@/components/RecordPage";
import { DecisionForm } from "@/components/RequisitionActions";
import { TonePill } from "@/components/StatusPill";
import { approvalQueue } from "@/lib/approval-queue";
import { decisionFacts } from "@/lib/decision-facts";
import { age, ago, day, money } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { STAGE } from "@/lib/requisition-journey";
import { getCurrentUser } from "@/lib/supabase/server";
import { contractsFor, orderChangesFor } from "@/lib/today";

const DAY = 86_400_000, SLOW = 3 * DAY;
const row = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 px-5 py-4 transition-colors hover:bg-brand-soft";
const list = "mt-3 divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white";

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ open?: string }> }) {
  const [{ open }, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const me = { id: profile.id, role: profile.role, organizationId: organization.id }, now = new Date();
  const approver = profile.role !== "REQUESTOR";

  const [queue, contracts, changes, decided, covering, people] = await Promise.all([
    approvalQueue(me),
    approver && hasModule(organization, "CONTRACTS") ? contractsFor(me) : [],
    approver ? orderChangesFor(me) : [],
    prisma.approvalStep.findMany({ where: { approverId: me.id, status: { in: ["APPROVED", "REJECTED"] }, decidedAt: { not: null }, requisition: { organizationId: organization.id } }, orderBy: { decidedAt: "desc" }, take: 6, select: { id: true, status: true, decidedAt: true, requisition: { select: { id: true, title: true, totalAmount: true, currency: true } } } }),
    prisma.user.findMany({ where: { organizationId: organization.id, delegateId: me.id, outOfOfficeUntil: { gt: now } }, select: { id: true, name: true, outOfOfficeUntil: true }, orderBy: { name: "asc" } }),
    prisma.user.findMany({ where: { organizationId: organization.id, id: { not: me.id }, role: { in: ["APPROVER", "PROCUREMENT", "ADMIN"] }, AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);

  const ids = queue.map(s => s.requisitionId);
  const [earlier, opened] = await Promise.all([
    ids.length ? prisma.approvalStep.groupBy({ by: ["requisitionId"], where: { requisitionId: { in: ids }, status: "APPROVED" }, _max: { decidedAt: true } }) : [],
    open && ids.includes(open) ? prisma.requisition.findFirst({ where: { id: open, organizationId: organization.id }, include: { lineItems: { include: { supplier: { select: { id: true, name: true, status: true, riskLevel: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] } } }) : null,
  ]);
  const facts = opened ? await decisionFacts(opened, organization) : [];
  // Someone further down the chain has only been holding it since the approval before theirs.
  const reached = new Map(earlier.map(e => [e.requisitionId, e._max.decidedAt] as const));
  const waiting = queue.map(s => ({ s, r: s.requisition, since: reached.get(s.requisitionId) ?? s.requisition.submittedAt ?? s.createdAt, away: s.approverId === me.id ? undefined : covering.find(c => c.id === s.approverId)?.name }))
    .sort((a, b) => a.since.getTime() - b.since.getTime());
  const others = [
    ...changes.map(c => ({ id: c.id, href: `/dashboard/purchase-orders/${c.purchaseOrderId}`, title: `Bigger order: ${c.purchaseOrder.poNumber}${c.purchaseOrder.supplier ? ` from ${c.purchaseOrder.supplier.name}` : ""}`, detail: `${c.requestedBy.name} wants to raise the total`, amount: money(Number(c.totalAfter), c.purchaseOrder.currency), since: c.createdAt })),
    ...contracts.map(c => ({ id: c.id, href: `/dashboard/contracts/${c.id}`, title: c.title, detail: `Contract ${c.contractNumber}`, amount: null, since: c.updatedAt })),
  ].sort((a, b) => a.since.getTime() - b.since.getTime());

  const total = waiting.length + others.length, slow = [...waiting, ...others].filter(w => now.getTime() - w.since.getTime() >= SLOW).length;
  const cover = profile.delegateId && profile.outOfOfficeUntil && profile.outOfOfficeUntil > now ? { name: people.find(p => p.id === profile.delegateId)?.name ?? null, until: day(profile.outOfOfficeUntil) } : null;
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const Waited = ({ since }: { since: Date }) => <span className={`block text-xs ${now.getTime() - since.getTime() >= SLOW ? "font-medium text-amber-800" : "text-gray-500"}`}>{now.getTime() - since.getTime() < 3_600_000 ? "Just arrived" : `Waiting ${age(since, now)}`}</span>;

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">My approvals</h1>
      <p className="mt-1 text-sm text-gray-600">{total === 0 ? "Nothing is waiting for you." : `${total} waiting for you${slow ? `, ${slow === total ? (total === 1 ? "for" : "all for") : `${slow} for`} 3 days or more` : ""}.`}</p>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-10">
          {total === 0 && <p className="rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">You&apos;re up to date. Anything else that needs you is on <Link href="/dashboard" className="font-medium text-brand underline underline-offset-2">Today</Link>.</p>}

          {waiting.length > 0 && (
            <section>
              <Heading>Purchase requests</Heading>
              <ul className={list}>
                {waiting.map(({ s, r, since, away }) => {
                  const on = opened?.id === r.id;
                  return (
                    <li key={r.id}>
                      <Link href={on ? "/dashboard/approvals" : `/dashboard/approvals?open=${r.id}`} scroll={false} prefetch={false} aria-expanded={on} className={row}>
                        <span className="min-w-0">
                          <span className={`block text-sm font-medium text-gray-900 ${on ? "break-words" : "truncate"}`}>{r.title}</span>
                          <span className="mt-0.5 block text-xs text-gray-500">{r.requestorId === me.id ? "Your own request" : r.requestor.name} · {s.stepLabel || STAGE[s.stepType] || "Approval"}{away ? ` · Covering for ${away}` : ""}</span>
                          {r.policyException && !on && <span className="mt-1.5 block"><TonePill label="Exception to policy" tone="waiting" /></span>}
                        </span>
                        <span className="flex items-center gap-3 text-right">
                          <span><span className="block text-sm font-medium text-gray-900">{money(Number(r.totalAmount), r.currency)}</span><Waited since={since} /></span>
                          <ChevronDown aria-hidden="true" className={`size-4 text-gray-400 transition-transform ${on ? "rotate-180" : ""}`} />
                        </span>
                      </Link>
                      {on && opened && (
                        <div className="border-t border-gray-100 px-5 pb-6 pt-4">
                          {r.requestorId === me.id && <p className="mb-3 max-w-[62ch] text-sm text-gray-600">You can decide this only because nobody else here can. It&apos;s recorded as self-approved.</p>}
                          {(opened.businessJustification || opened.description) && <p className="max-w-[68ch] whitespace-pre-line break-words text-sm leading-relaxed text-gray-700">{opened.businessJustification || opened.description}</p>}
                          <ul className="mt-3 divide-y divide-gray-100 border-y border-gray-100">
                            {opened.lineItems.slice(0, 5).map(l => (
                              <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-2.5 text-sm">
                                <span className="min-w-0 break-words text-gray-900">{l.description}<span className="block text-gray-500">{l.supplier?.name ?? "No supplier chosen"}{l.pricingType === "AMOUNT" ? "" : `, ${Number(l.quantity)}${l.unit ? ` ${l.unit}` : ""} × ${money(Number(l.unitPrice), r.currency)}`}</span></span>
                                <span className="text-gray-900">{money(Number(l.lineTotal), r.currency)}</span>
                              </li>
                            ))}
                          </ul>
                          {opened.lineItems.length > 5 && <p className="mt-2 text-sm text-gray-500">And {opened.lineItems.length - 5} more.</p>}
                          {facts.length > 0 && <Facts facts={facts} />}
                          <DecisionForm key={s.id} url={`/api/requisitions/${r.id}/approve`} />
                          <Link href={`/dashboard/requisitions/${r.id}`} className="mt-4 inline-block text-sm font-medium text-brand underline-offset-2 hover:underline">Open the full request, {r.requisitionNumber}</Link>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {others.length > 0 && (
            <section>
              <Heading>{changes.length && contracts.length ? "Orders and contracts" : changes.length ? "Orders" : "Contracts"}</Heading>
              <ul className={list}>
                {others.map(o => (
                  <li key={o.id}><Link href={o.href} className={row}>
                    <span className="min-w-0"><span className="block truncate text-sm font-medium text-gray-900">{o.title}</span><span className="mt-0.5 block truncate text-xs text-gray-500">{o.detail}</span></span>
                    <span className="text-right">{o.amount && <span className="block text-sm font-medium text-gray-900">{o.amount}</span>}<Waited since={o.since} /></span>
                  </Link></li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="space-y-10">
          <section>
            <Heading>When you&apos;re away</Heading>
            <AwayCover now={cover} people={people} first={iso(now)} last={iso(new Date(now.getTime() + 89 * DAY))} />
            {covering.length > 0 && <ul className="mt-4 space-y-1 border-t border-gray-200 pt-4 text-sm text-gray-700">{covering.map(c => <li key={c.id}>You&apos;re covering for <span className="font-medium text-gray-900">{c.name}</span> until {day(c.outOfOfficeUntil!)}.</li>)}</ul>}
          </section>
          {decided.length > 0 && (
            <section>
              <Heading>Your latest decisions</Heading>
              <ul className="mt-3 space-y-3">
                {decided.map(d => (
                  <li key={d.id} className="text-sm">
                    <Link href={`/dashboard/requisitions/${d.requisition.id}`} className="block truncate font-medium text-gray-900 underline-offset-2 hover:underline">{d.requisition.title}</Link>
                    <span className="text-gray-500"><span className={d.status === "REJECTED" ? "text-red-700" : "text-moss"}>{d.status === "REJECTED" ? "Rejected" : "Approved"}</span> {ago(d.decidedAt!, now)}, {money(Number(d.requisition.totalAmount), d.requisition.currency)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
