import type { ReactNode } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ActivityLog } from "@/components/ActivityLog";
import { Heading, Panel, Progress } from "@/components/RecordPage";
import { OrderStatusPill, RiskPill, SupplierStatusPill } from "@/components/StatusPill";
import { EditSupplier, OnboardingDecision, SupplierStanding, SyncSupplier, type SupplierForm } from "@/components/SupplierActions";
import { documentsShown, SupplierDocuments } from "@/components/SupplierDocuments";
import type { SitePay } from "@/components/SiteBank";
import { SupplierSites, type SiteView } from "@/components/SupplierSites";
import { AskException, CloseFinding, DecideException, NewFinding, RiskFlags } from "@/components/SupplierRiskActions";
import { getAuditLogs } from "@/lib/audit";
import { fingerprint } from "@/lib/erp/sync";
import { ago, day, money } from "@/lib/format";
import { INTEGRATION_CATALOG } from "@/lib/integrations-catalog";
import { hasModule } from "@/lib/licensing";
import { applicableQuestions, computeChecklist, type ChecklistItem } from "@/lib/onboarding";
import { LIVE_ORDER } from "@/lib/order-status";
import { canEditSupplier, orderScopeFor } from "@/lib/permissions";
import { WITH_APPROVAL } from "@/lib/order-approval";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";
import { accountText, approveProblem, bankCountry } from "@/lib/site-bank";
import { addSums, sortingInUse, spendBySite, supplierSight, type Sum } from "@/lib/supplier-table";
import { supplierHeadline, supplierJourney } from "@/lib/supplier-journey";
import { coverage, DOMAIN_WEIGHTS, type RiskBreakdown } from "@/lib/supplier-risk";
import { otherApprovers } from "@/lib/supplier-approval";
import { atHome } from "@/lib/supplier-sites-server";
import { hasTprm } from "@/lib/tprm/access";
import { OPEN } from "@/lib/tprm/assess";
import { standing } from "@/lib/tprm/standing";
import { bankAccount, ownChange, supplierRights } from "@/lib/supplier-rules";

const ERP = INTEGRATION_CATALOG.filter(d => d.category === "erp").map(d => d.key);
const DOMAINS = Object.keys(DOMAIN_WEIGHTS);
const word = (score: number) => (score >= 75 ? "Critical" : score >= 50 ? "High" : score >= 25 ? "Medium" : "Low");
const ADVICE = { approve: "The onboarding agent suggests approving", request_changes: "The onboarding agent suggests asking for changes", investigate: "The onboarding agent suggests looking closer first" };
const List = ({ children }: { children: ReactNode }) => <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">{children}</ul>;

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, result] = await Promise.all([params, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const s = await prisma.supplier.findFirst({
    where: { id, organizationId: organization.id }, omit: { portalTokenHash: true },
    include: { contacts: { orderBy: [{ isPrimary: "desc" }, { name: "asc" }] }, assignedUser: { select: { name: true } }, requestedBy: { select: { name: true } }, documents: { orderBy: { createdAt: "desc" } }, onboardingProfile: true, sites: { orderBy: [{ isMain: "desc" }, { active: "desc" }, { name: "asc" }], include: { bankAccounts: { where: { status: { in: ["WAITING", "APPROVED"] } } }, _count: { select: { purchaseOrders: true, requisitionLines: true, invoices: true, bankAccounts: { where: { status: { in: ["APPROVED", "REPLACED"] } } } } } } } },
  });
  if (!s) notFound();

  const risk = hasModule(organization, "SUPPLIER_RISK"), rights = supplierRights(profile, s, await canEditSupplier(profile, s)), { manage } = rights;
  const insight = risk && rights.insight, pending = s.status === "PENDING_APPROVAL", stopped = s.status === "BLOCKED" || s.status === "INACTIVE";
  const mine = { organizationId: organization.id, supplierId: s.id, ...orderScopeFor(profile) };
  const waiting = s.sites.flatMap(x => x.bankAccounts.filter(a => a.status === "WAITING").map(a => ({ ...a, site: x.name })));
  const own = pending && manage ? ownChange(s, profile.id) ?? (waiting.some(a => a.enteredById === profile.id) ? "bank" as const : null) : null;
  const [questions, orders, openOrders, findings, exceptions, contracts, people, logs, erp, others, atSites, bySite] = await Promise.all([
    risk && pending ? applicableQuestions(organization.id, s) : [],
    prisma.purchaseOrder.findMany({ where: mine, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, poNumber: true, status: true, createdAt: true, site: { select: { name: true } }, ...WITH_APPROVAL } }),
    prisma.purchaseOrder.count({ where: { ...mine, status: { in: LIVE_ORDER as never } } }),
    insight ? prisma.riskFinding.findMany({ where: { supplierId: s.id }, orderBy: [{ createdAt: "desc" }], take: 30, include: { owner: { select: { name: true } } } }) : [],
    insight ? prisma.riskException.findMany({ where: { supplierId: s.id }, orderBy: { createdAt: "desc" }, take: 20, include: { requestedBy: { select: { name: true } }, approvedBy: { select: { name: true } } } }) : [],
    manage && hasModule(organization, "CONTRACTS") ? prisma.contract.findMany({ where: { organizationId: organization.id, supplierId: s.id }, orderBy: { updatedAt: "desc" }, take: 5, select: { id: true, title: true, contractNumber: true, status: true, endDate: true } }) : [],
    manage ? prisma.user.findMany({ where: { organizationId: organization.id }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : [],
    stopped && rights.insight ? getAuditLogs(organization.id, { entity: "SUPPLIER", entityId: s.id, limit: 30 }) : [],
    manage && risk ? prisma.integration.count({ where: { organizationId: organization.id, status: "CONNECTED", key: { in: ERP } } }) : 0,
    own || waiting.length ? otherApprovers(organization.id, profile.id) : [],
    s.sites.length ? prisma.purchaseOrder.groupBy({ by: ["siteId"], where: { organizationId: organization.id, supplierId: s.id, siteId: { not: null }, status: { in: LIVE_ORDER as never } }, _count: true }) : [],
    s.sites.length > 1 && supplierSight(organization, profile.role).spend ? spendBySite(organization.id, s.id) : null,
  ]);

  // With third-party risk switched on, the detail is in their risk file and this page points to it.
  const file = insight && hasTprm(organization) && (profile.role === "PROCUREMENT" || profile.role === "ADMIN") ? `/dashboard/risk/${s.id}` : null;
  const rounds = file ? await prisma.riskAssessment.findMany({ where: { supplierId: s.id, status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" }, take: 4, select: { status: true, dueDate: true, createdById: true, decision: true, decidedAt: true } }) : [];
  const assessed = file ? standing(rounds.find(a => OPEN.includes(a.status)), rounds.find(a => a.status === "DECIDED")) : null, doubt = assessed && (assessed.key !== "decided" || assessed.tone === "bad");
  const checklist = computeChecklist({ supplier: s, profile: s.onboardingProfile, documents: s.documents, questions: questions.map(q => ({ fieldKey: q.fieldKey, name: q.name, required: q.required })), answers: s.customFieldAnswers as Record<string, unknown> | null });
  const missing = risk && pending ? checklist.missing : [];
  const now = new Date();
  const docs = documentsShown(s.documents, now);
  const toCheck = docs.filter(d => d.shown === "PENDING").length;
  const reason = logs.map(l => l.request?.details as { to?: string; reason?: string } | undefined).find(d => d?.to === s.status)?.reason ?? null;
  const state = { onboarding: risk, missing: missing.length, toCheck: insight ? toCheck : 0, manage, reason, own };
  const breakdown = insight ? (s.riskBreakdown as unknown as RiskBreakdown | null) : null;
  const advice = pending && insight ? (s.onboardingRecommendation as { decision: keyof typeof ADVICE; reasoning: string; at: string } | null) : null;
  const open = findings.filter(f => f.status !== "CLOSED"), closed = findings.length - open.length;
  const account = bankAccount(s, s.onboardingProfile), shownAccount = account && `${account.name ?? "Account"}, ending ${account.number.slice(-4)}`;
  // Changes go there by themselves. What's shown is whether they have.
  const behind = manage && !!s.erpSent && s.erpSent !== fingerprint(s), sentAs = `Yes${s.erpSupplierId ? `, as ${s.erpSupplierId}` : ""}`;
  const inErp = s.erpSyncStatus === "FAILED" ? (s.erpSyncedAt ? `${sentAs}, but the last update didn't get through` : "The last attempt failed") : !s.erpSyncedAt ? null : !behind ? sentAs : `${sentAs}. ${pending ? "Changes go there once they're approved again" : erp > 0 ? "The latest changes are on their way" : "The latest changes weren't sent, because no ERP is connected"}`;
  const details = ([
    ["Category", [s.category, s.subcategory].filter(Boolean).join(", ")], ["Tier", s.tier], ["Group", s.groupName], ["Cost centre", s.costCenter], ["Tags", s.tags.join(", ")], ["Address", [s.addressLine1, s.addressLine2, s.city, s.state, s.postalCode, s.country].filter(Boolean).join(", ")], ["Website", s.website],
    ["Payment terms", s.paymentTerms], ["Currency", s.currency], ["Orders are sent by", { EMAIL: "Email", CXML: "cXML", MANUAL: "Hand, outside the platform" }[s.poTransmissionMethod ?? "EMAIL"]], ["Looked after by", s.assignedUser?.name],
    ...(rights.insight ? [["Legal name", s.onboardingProfile?.legalName], ["Tax ID", s.taxId ?? s.onboardingProfile?.gstNumber ?? s.onboardingProfile?.taxIdValue ?? s.onboardingProfile?.panNumber]] : []),
    ...(manage ? [["Bank account", shownAccount], ["In the ERP", inErp]] : []),
    ["On-time delivery", s.onTimeDelivery != null ? `${Math.round(s.onTimeDelivery)}%` : null], ["Why we need them", s.businessJustification],
  ] as [string, string | null | undefined][]).filter(([, v]) => v);
  const form = Object.fromEntries(["name", "category", "contactName", "contactEmail", "contactPhone", "website", "addressLine1", "addressLine2", "city", "state", "postalCode", "country", "taxId", "tier", "groupName", "costCenter", "paymentTerms", "currency", "cxmlEndpoint", "assignedUserId"].map(k => [k, (s[k as keyof typeof s] as string | null) ?? ""]).concat([["tags", s.tags.join(", ")]]));
  const suggested = await sortingInUse(organization.id);
  // Accounts given for their sites are approved together with the supplier, so whoever approves sees them too.
  const siteAccounts = waiting.map(a => `${a.site}: ${accountText(a)}`).join("; "), shownAccounts = [shownAccount, siteAccounts].filter(Boolean).join("; ") || null;
  const sums = (x: Sum[]) => x.map(v => money(v.amount, v.currency)).join(" + "), all = bySite ? addSums([...bySite.values()].flat()) : [], unplaced = bySite?.get(null);
  const spend = (id: string) => { const x = bySite?.get(id); return x ? { text: sums(x), share: all.length === 1 ? Math.round((x[0].amount / all[0].amount) * 100) : null } : null; };
  const who = others.length > 3 ? "Anyone else in Procurement or an Admin can" : others.length ? `${either(others.map(o => o.name))} can` : "Nobody else here can yet, so an Admin needs to add someone to Procurement";
  const moved = s.contactChangedAt && now.getTime() - s.contactChangedAt.getTime() < 30 * 864e5 ? `${s.contactChangedByName ?? "A colleague"} changed this supplier's contact email ${ago(s.contactChangedAt)}, so don't rely on anything that came from it.` : null;
  const payOf = (x: (typeof s.sites)[number]): SitePay => {
    const at = x.bankAccounts.find(a => a.status === "APPROVED"), w = x.bankAccounts.find(a => a.status === "WAITING");
    return {
      main: shownAccount, own: x.getsPaid && !x.isMain, now: at ? { text: accountText(at), since: at.decidedAt ? `since ${day(at.decidedAt)}, approved by ${at.decidedByName}` : "" } : null, moved, country: bankCountry(x.country, s.country), pending, usable: !stopped,
      waiting: w ? { id: w.id, text: accountText(w), by: w.enteredById === profile.id ? "you" : w.enteredByName ?? "the supplier", when: ago(w.createdAt), how: w.how, mine: w.enteredById === profile.id, no: approveProblem(w, s, profile.id), others: who } : null,
    };
  };
  const sites: SiteView[] = s.sites.map(x => atHome(x, s)).map(x => ({
    ...(Object.fromEntries((["name", "code", "addressLine1", "addressLine2", "city", "state", "postalCode", "country", "contactName", "contactEmail", "contactPhone", "cxmlEndpoint", "paymentTerms", "currency"] as const).map(k => [k, x[k] ?? ""])) as unknown as SiteView),
    id: x.id, isMain: x.isMain, takesOrders: x.takesOrders, shipsGoods: x.shipsGoods, getsPaid: x.getsPaid, active: x.active, stoppedReason: rights.insight ? x.stoppedReason : null, method: x.poTransmissionMethod ?? "", taxId: rights.insight ? x.taxId ?? "" : "",
    openOrders: atSites.find(o => o.siteId === x.id)?._count ?? 0, used: x._count.purchaseOrders + x._count.requisitionLines + x._count.invoices + x._count.bankAccounts > 0, spend: spend(x.id), pay: manage ? payOf(s.sites.find(y => y.id === x.id)!) : null,
  }));

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2"><SupplierStatusPill status={s.status} />{insight && <RiskPill level={s.riskLevel} />}{s.preferred && <span className="text-xs font-medium text-good">Preferred</span>}</div>
          <h1 className="mt-2 break-words text-2xl font-semibold text-gray-900">{s.name}</h1>
          <p className="mt-1 break-words text-sm text-gray-600">{supplierHeadline(s, state)}</p>
        </div>
        {s.code && <p className="font-mono text-sm text-gray-500">{s.code}</p>}
      </header>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-10">
          {pending && (manage || (rights.work && missing.length > 0)) && (
            <Panel title={!manage ? "What they still need to send" : missing.length === 0 ? (own ? "Someone else has to approve them" : "Approve this supplier?") : `${missing.length} thing${missing.length === 1 ? "" : "s"} still needed`}>
              {own && missing.length === 0 && <p className="mt-1 break-words text-sm text-gray-600">{own === "bank" ? `You entered their bank details${shownAccounts ? ` (${shownAccounts})` : ""}` : `You changed their contact email${s.contactChangedFrom ? ` from ${s.contactChangedFrom}` : ""}`}, so a second person checks {own === "bank" ? "them" : "it"} before any money goes {own === "bank" ? "there" : "to them"}. {others.length > 0 ? `${others.length > 3 ? "Anyone else in Procurement or an Admin" : either(others.map(o => o.name))} can approve.` : "Nobody else here can approve suppliers yet, so an Admin needs to add someone to Procurement first."}</p>}
              {!own && manage && s.contactChangedAt && missing.length === 0 && <p className="mt-3 break-words rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">{s.contactChangedByName ?? "A colleague"} changed their contact email {ago(s.contactChangedAt)}{s.contactChangedFrom && `, from ${s.contactChangedFrom}`}{s.contactEmail ? ` to ${s.contactEmail}` : ""}. Whoever has that address can fill in the bank details, so phone the supplier on a number you already know and confirm both{shownAccounts && ` (${shownAccounts})`}.</p>}
              {!own && manage && s.bankChangedById && missing.length === 0 && <p className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">{s.bankChangedByName ?? "A colleague"} entered their bank details{s.bankChangedAt && ` ${ago(s.bankChangedAt)}`}{shownAccounts && `: ${shownAccounts}`}. Confirm {siteAccounts ? "each account" : "the account"} with the supplier by phone, on a number you already know, before you approve.</p>}
              {!own && manage && siteAccounts && !s.bankChangedById && !s.contactChangedAt && missing.length === 0 && <p className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">Approving them also approves the bank account{waiting.length === 1 ? "" : "s"} they gave for {siteAccounts}. You can <a href="#sites" className="font-medium underline underline-offset-2">see {waiting.length === 1 ? "it" : "them"} in full</a> first.</p>}
              {manage && !own && missing.length === 0 && <p className="mt-1 text-sm text-gray-600">Once approved, people can order from them.{risk && toCheck > 0 && ` ${toCheck} document${toCheck === 1 ? " hasn't" : "s haven't"} been checked yet. You'll find ${toCheck === 1 ? "it" : "them"} below.`}</p>}
              {file && manage && doubt && missing.length === 0 && <p className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">{assessed.key === "none" ? "Nobody has assessed their risk yet." : assessed.key === "decided" ? "Their risk was looked at and not accepted." : `Their risk assessment isn't finished: ${assessed.text.charAt(0).toLowerCase()}${assessed.text.slice(1)}.`} <Link href={`${file}?tab=assessment`} className="font-medium underline underline-offset-2">Open it</Link></p>}
              {advice && missing.length === 0 && <div className="mt-3 border-l-2 border-brand pl-4 text-sm"><p className="font-medium text-gray-900">{ADVICE[advice.decision]}</p><p className="mt-1 whitespace-pre-line break-words text-gray-700">{advice.reasoning}</p></div>}
              {missing.length > 0 && <Missing items={missing} />}
              {manage && missing.length > 0 && !s.contactEmail && <p className="mt-4 text-sm text-amber-800">There&apos;s no contact email, so they can&apos;t be invited. Add one under Edit details.</p>}
              {manage && <OnboardingDecision id={s.id} name={s.name} email={s.contactEmail} invited={!!s.portalInvitedAt} missing={missing.length} onboarding={risk} second={own ? others.map(o => o.name) : null} />}
            </Panel>
          )}

          {insight && (docs.length > 0 || rights.work) && (
            <section>
              <Heading>Documents</Heading>
              <SupplierDocuments supplierId={s.id} country={s.country} docs={docs} manage={manage} work={rights.work} />
            </section>
          )}

          {insight && !file && (
            <section id="risk" className="scroll-mt-28">
              <Heading>Risk</Heading>
              {breakdown ? (
                <>
                  <p className="mt-1 text-sm text-gray-600">{breakdown.knockOut ? "Critical, because of a confirmed sanctions match." : `Rated ${breakdown.riskLevel.toLowerCase()} from what's on file, ${ago(new Date(breakdown.computedAt))}.`}{breakdown.escalated && !breakdown.knockOut && " Raised to critical because you depend on them and several areas score high."}{s.nextReassessmentDue && ` Due to be looked at again by ${day(s.nextReassessmentDue)}.`}</p>
                  <List>
                    {[...breakdown.domains].sort((a, b) => b.score - a.score).map(d => (
                      <li key={d.domain}><details className="group py-3"><summary className="flex cursor-pointer items-center justify-between gap-4 text-sm"><span className="font-medium text-gray-900">{d.domain}</span><span className={d.score >= 50 ? "font-medium text-red-700" : d.score >= 25 ? "text-amber-800" : "text-gray-500"}>{word(d.score)}</span></summary><ul className="mt-2 space-y-1 text-sm text-gray-600">{d.rationale.map(r => <li key={r} className="break-words">{r}</li>)}</ul></details></li>
                    ))}
                  </List>
                  {breakdown.unscored.length > 0 && <p className="mt-3 text-sm text-gray-500">Not assessed, because nothing on file covers it: {breakdown.unscored.map(u => u.domain.toLowerCase()).join(", ")}.</p>}
                </>
              ) : <p className="mt-1 text-sm text-gray-600">Not assessed yet.</p>}
              {manage && <RiskFlags id={s.id} rated={!!s.riskLevel} critical={s.businessCritical} sanctions={s.sanctionsConfirmed} />}

              <h3 className="mt-8 text-sm font-semibold text-gray-900">Problems to fix</h3>
              {open.length === 0 ? <p className="mt-1 text-sm text-gray-600">None open.{closed > 0 && ` ${closed} fixed.`}</p> : (
                <List>
                  {open.map(f => { const late = f.dueDate && f.dueDate < now; return (
                    <li key={f.id} className="py-3.5 text-sm">
                      <p className="break-words font-medium text-gray-900">{f.description}</p>
                      <p className={late ? "text-red-700" : "text-gray-500"}>{[f.domain, `${f.severity.toLowerCase()} severity`, f.dueDate && `${late ? "was due" : "due"} ${day(f.dueDate)}`, f.owner?.name].filter(Boolean).join(", ")}</p>
                      {manage && <div className="mt-2"><CloseFinding id={s.id} findingId={f.id} /></div>}
                    </li>
                  ); })}
                </List>
              )}
              {exceptions.length > 0 && (
                <>
                  <h3 className="mt-8 text-sm font-semibold text-gray-900">Accepted risks</h3>
                  <List>
                    {exceptions.map(x => { const over = x.status === "EXPIRED" || (x.status === "APPROVED" && x.expiresAt && x.expiresAt < now); return (
                      <li key={x.id} className="py-3.5 text-sm">
                        <p className="break-words font-medium text-gray-900">{x.justification}</p>
                        <p className="text-gray-500">{x.domain ? `${x.domain}. ` : ""}{x.status === "PENDING" ? `${x.requestedBy.name} is asking for this to be accepted.` : x.status === "REJECTED" ? `Not accepted${x.approvedBy ? ` by ${x.approvedBy.name}` : ""}.` : over ? "No longer accepted: it ran out." : `Accepted by ${x.approvedBy?.name ?? "Procurement"}${x.expiresAt ? ` until ${day(x.expiresAt)}` : ""}.`}</p>
                        {manage && x.status === "PENDING" && x.requestedById !== profile.id && <DecideException id={s.id} exceptionId={x.id} />}
                      </li>
                    ); })}
                  </List>
                </>
              )}
              <div className="mt-4 flex flex-wrap gap-x-5 gap-y-3">{manage && <NewFinding id={s.id} domains={DOMAINS} />}<AskException id={s.id} domains={DOMAINS} /></div>
            </section>
          )}

          <SupplierSites supplierId={s.id} name={s.name} sites={sites} country={s.country ?? ""} edit={rights.edit} manage={manage} unplaced={unplaced ? sums(unplaced) : null} usual={{ email: s.contactEmail ?? "", method: s.poTransmissionMethod ?? "EMAIL", terms: s.paymentTerms ?? "", currency: s.currency ?? "" }} />

          {orders.length > 0 && (
            <section>
              <Heading>{profile.role === "REQUESTOR" ? "Your orders with them" : "Latest orders"}</Heading>
              <List>
                {orders.map(o => (
                  <li key={o.id}><Link href={`/dashboard/purchase-orders/${o.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 py-3 text-sm hover:bg-brand-soft">
                    <span className="min-w-0"><span className="block truncate font-medium text-gray-900">{o.requisition?.title ?? o.poNumber}</span><span className="block truncate text-gray-500">{[o.requisition && o.poNumber, o.site?.name, ago(o.createdAt)].filter(Boolean).join(" · ")}</span></span>
                    <span className="text-right"><span className="block text-gray-900">{money(Number(o.totalAmount), o.currency)}</span><OrderStatusPill status={o.status} order={o} /></span>
                  </Link></li>
                ))}
              </List>
            </section>
          )}

          {contracts.length > 0 && (
            <section>
              <Heading>Contracts</Heading>
              <List>{contracts.map(c => <li key={c.id}><Link href={`/dashboard/contracts/${c.id}`} className="block py-3 text-sm hover:bg-brand-soft"><span className="block truncate font-medium text-gray-900">{c.title}</span><span className="block text-gray-500">{[c.contractNumber, c.status.replace(/_/g, " ").toLowerCase(), c.endDate && `ends ${day(c.endDate)}`].filter(Boolean).join(" · ")}</span></Link></li>)}</List>
            </section>
          )}

          {details.length > 0 && <section><Heading>Details</Heading><dl className="mt-3 grid gap-x-8 gap-y-4 sm:grid-cols-2">{details.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-gray-500">{k}</dt><dd className="mt-0.5 break-words text-sm text-gray-900">{v}</dd></div>)}</dl></section>}

          {rights.edit && (
            <div className="flex flex-wrap items-start gap-2.5">
              <EditSupplier id={s.id} people={people} suggested={suggested} start={{ ...form, poTransmissionMethod: s.poTransmissionMethod ?? "EMAIL", preferred: s.preferred } as SupplierForm} />
              {erp > 0 && s.status === "ACTIVE" && <SyncSupplier id={s.id} synced={s.erpSyncStatus === "SYNCED"} />}
              {manage && !pending && <SupplierStanding id={s.id} name={s.name} status={s.status} approvedBefore={s.onboardingStage === "ACTIVE"} sanctions={s.sanctionsConfirmed} openOrders={openOrders} />}
            </div>
          )}
        </div>

        <aside className="space-y-10">
          {insight && (
            <section>
              <Heading>Risk rating</Heading>
              <div className="mt-3"><RiskPill level={s.riskLevel} /></div>
              {breakdown ? (
                <>
                  <p className="mt-2 text-sm text-gray-600">{breakdown.riskScore} out of 100, where higher is riskier. {coverage(breakdown)}{breakdown.unscored.length > 0 && ", because nothing on file covers the rest"}.</p>
                  {!file && <a href="#risk" className="mt-1 inline-block text-sm font-medium text-brand underline-offset-2 hover:underline">See what it&apos;s based on</a>}
                </>
              ) : !s.riskLevel && <p className="mt-2 text-sm text-gray-600">{file ? "It's worked out with the daily check, or from an assessment." : manage ? <>It can be worked out now under <a href="#risk" className="font-medium text-brand underline-offset-2 hover:underline">Risk</a>.</> : "Procurement hasn't rated them yet."}</p>}
              {file && <><p className="mt-3 text-sm text-gray-900">{assessed!.text}</p>{open.length > 0 && <p className="text-sm text-gray-600">{open.length} problem{open.length === 1 ? "" : "s"} to fix</p>}<Link href={file} className="mt-1 inline-block text-sm font-medium text-brand underline-offset-2 hover:underline">Open their risk file</Link></>}
            </section>
          )}
          <section><Heading>Progress</Heading><Progress items={supplierJourney(s, state)} /></section>
          {(s.contactName || s.contactEmail || s.contactPhone || s.contacts.length > 0) && (
            <section>
              <Heading>Who to talk to</Heading>
              <ul className="mt-3 space-y-4">
                {[{ id: "main", name: s.contactName, title: null as string | null, email: s.contactEmail, phone: s.contactPhone }, ...s.contacts.filter(c => c.email !== s.contactEmail)].filter(c => c.name || c.email || c.phone).map(c => (
                  <li key={c.id} className="min-w-0 text-sm">
                    {c.name && <p className="font-medium text-gray-900">{c.name}{c.title && <span className="font-normal text-gray-500">, {c.title}</span>}</p>}
                    {c.email && <a href={`mailto:${c.email}`} className="block break-all text-brand underline-offset-2 hover:underline">{c.email}</a>}
                    {c.phone && <a href={`tel:${c.phone}`} className="block text-gray-600 hover:underline">{c.phone}</a>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {manage && <div className="hidden lg:block"><ActivityLog key={s.updatedAt.getTime()} entity="SUPPLIER" entityId={s.id} title="Activity" /></div>}
        </aside>
      </div>
    </div>
  );
}

const either = (n: string[]) => (n.length < 2 ? n[0] : `${n.slice(0, -1).join(", ")} or ${n[n.length - 1]}`);

function Missing({ items }: { items: ChecklistItem[] }) {
  return (
    <dl className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">
      {[...new Set(items.map(i => i.group))].map(g => (
        <div key={g}><dt className="text-sm font-medium text-gray-900">{g}</dt>{items.filter(i => i.group === g).map(i => <dd key={i.key} className="mt-0.5 break-words text-sm text-gray-600">{i.label}{i.detail && <span className="text-red-700">: {i.detail}</span>}</dd>)}</div>
      ))}
    </dl>
  );
}
