import type { ReactNode } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { ActivityLog } from "@/components/ActivityLog";
import { Heading, Panel, Progress } from "@/components/RecordPage";
import { ContractStatusPill, InvoiceStatusPill, OrderStatusPill, RiskPill, SupplierStatusPill, TonePill } from "@/components/StatusPill";
import { Bars, box, Card, CardLink, FieldGroup, KeyFigures, Monogram, type KeyFigure } from "@/components/SupplierParts";
import { td, th } from "@/components/SupplierTable";
import { Tabs } from "@/components/Tabs";
import { Chart } from "@/components/analytics/Charts";
import { EditSupplier, OnboardingDecision, SupplierStanding, SyncSupplier, type SupplierForm } from "@/components/SupplierActions";
import { documentsShown, SupplierDocuments } from "@/components/SupplierDocuments";
import type { SitePay } from "@/components/SiteBank";
import { SupplierSites, type SiteView } from "@/components/SupplierSites";
import { AskException, CloseFinding, DecideException, NewFinding, RiskFlags } from "@/components/SupplierRiskActions";
import { getAuditLogs } from "@/lib/audit";
import { fingerprint } from "@/lib/erp/sync";
import { ago, day, money, moneyShort, whole } from "@/lib/format";
import { LINKED_KEYS, RELAY_KEYS } from "@/lib/integrations-catalog";
import { hasModule } from "@/lib/licensing";
import { applicableQuestions, computeChecklist, type ChecklistItem } from "@/lib/onboarding";
import { LIVE_ORDER } from "@/lib/order-status";
import { canEditSupplier, orderScopeFor } from "@/lib/permissions";
import { WITH_APPROVAL } from "@/lib/order-approval";
import { DOC_TYPE_LABELS } from "@/lib/onboarding-requirements";
import { prisma } from "@/lib/prisma";
import { convert, ratesNote, showIn } from "@/lib/rates";
import { nextFor } from "@/lib/supplier-next";
import { changeWords, performance } from "@/lib/supplier-profile";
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

const SHORT = 5, LONG = 100;
const DOMAINS = Object.keys(DOMAIN_WEIGHTS);
const word = (score: number) => (score >= 75 ? "Critical" : score >= 50 ? "High" : score >= 25 ? "Medium" : "Low");
const ADVICE = { approve: "The onboarding agent suggests approving", request_changes: "The onboarding agent suggests asking for changes", investigate: "The onboarding agent suggests looking closer first" };
const List = ({ children }: { children: ReactNode }) => <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">{children}</ul>;

export default async function SupplierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string | string[] }> }) {
  const [{ id }, query, result] = await Promise.all([params, searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const s = await prisma.supplier.findFirst({
    where: { id, organizationId: organization.id }, omit: { portalTokenHash: true },
    include: { contacts: { orderBy: [{ isPrimary: "desc" }, { name: "asc" }] }, assignedUser: { select: { name: true } }, requestedBy: { select: { name: true } }, documents: { orderBy: { createdAt: "desc" } }, onboardingProfile: true, sites: { orderBy: [{ isMain: "desc" }, { active: "desc" }, { name: "asc" }], include: { bankAccounts: { where: { status: { in: ["WAITING", "APPROVED"] } } }, _count: { select: { purchaseOrders: true, requisitionLines: true, invoices: true, bankAccounts: { where: { status: { in: ["APPROVED", "REPLACED"] } } } } } } } },
  });
  if (!s) notFound();

  const risk = hasModule(organization, "SUPPLIER_RISK"), rights = supplierRights(profile, s, await canEditSupplier(profile, s)), { manage } = rights;
  const insight = risk && rights.insight, pending = s.status === "PENDING_APPROVAL", stopped = s.status === "BLOCKED" || s.status === "INACTIVE";
  const mine = { organizationId: organization.id, supplierId: s.id, ...orderScopeFor(profile) }, theirs = { organizationId: organization.id, supplierId: s.id }, sight = supplierSight(organization, profile.role), invoicing = manage && hasModule(organization, "INVOICING"), contracting = manage && hasModule(organization, "CONTRACTS");
  const waiting = s.sites.flatMap(x => x.bankAccounts.filter(a => a.status === "WAITING").map(a => ({ ...a, site: x.name })));
  const own = pending && manage ? ownChange(s, profile.id) ?? (waiting.some(a => a.enteredById === profile.id) ? "bank" as const : null) : null;
  const [asked, orders, openOrders, findings, exceptions, contracts, people, logs, erp, inOthers, others, atSites, bySite, orderCount, invoices, invoiceCount, placed, billed, show] = await Promise.all([
    risk && (pending || rights.insight) ? applicableQuestions(organization.id, s) : [],
    prisma.purchaseOrder.findMany({ where: mine, orderBy: { createdAt: "desc" }, take: LONG, select: { id: true, poNumber: true, status: true, createdAt: true, expectedDelivery: true, site: { select: { name: true } }, ...WITH_APPROVAL } }),
    prisma.purchaseOrder.count({ where: { ...mine, status: { in: LIVE_ORDER as never } } }),
    insight ? prisma.riskFinding.findMany({ where: { supplierId: s.id }, orderBy: [{ createdAt: "desc" }], take: 30, include: { owner: { select: { name: true } } } }) : [],
    insight ? prisma.riskException.findMany({ where: { supplierId: s.id }, orderBy: { createdAt: "desc" }, take: 20, include: { requestedBy: { select: { name: true } }, approvedBy: { select: { name: true } } } }) : [],
    contracting ? prisma.contract.findMany({ where: { organizationId: organization.id, supplierId: s.id }, orderBy: { updatedAt: "desc" }, take: LONG, select: { id: true, title: true, contractNumber: true, status: true, startDate: true, endDate: true, autoRenew: true, value: true, currency: true } }) : [],
    manage ? prisma.user.findMany({ where: { organizationId: organization.id }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : [],
    stopped && rights.insight ? getAuditLogs(organization.id, { entity: "SUPPLIER", entityId: s.id, limit: 30 }) : [],
    manage && risk ? prisma.integration.count({ where: { organizationId: organization.id, status: "CONNECTED", key: { in: RELAY_KEYS } } }) : 0,
    manage ? prisma.integrationLink.findMany({ where: { entity: "SUPPLIER", entityId: s.id, integration: { organizationId: organization.id, key: { in: LINKED_KEYS }, status: { not: "DISCONNECTED" } } }, orderBy: { createdAt: "asc" }, select: { status: true, externalId: true, error: true, integration: { select: { name: true } } } }) : [],
    own || waiting.length ? otherApprovers(organization.id, profile.id) : [],
    s.sites.length ? prisma.purchaseOrder.groupBy({ by: ["siteId"], where: { organizationId: organization.id, supplierId: s.id, siteId: { not: null }, status: { in: LIVE_ORDER as never } }, _count: true }) : [],
    s.sites.length > 1 && sight.spend ? spendBySite(organization.id, s.id) : null,
    prisma.purchaseOrder.count({ where: mine }),
    invoicing ? prisma.invoice.findMany({ where: theirs, orderBy: { invoiceDate: "desc" }, take: LONG, select: { id: true, invoiceNumber: true, invoiceDate: true, dueDate: true, status: true, totalAmount: true, currency: true, purchaseOrder: { select: { poNumber: true } } } }) : [],
    invoicing ? prisma.invoice.count({ where: theirs }) : 0,
    sight.spend ? prisma.purchaseOrder.findMany({ where: { ...theirs, status: { notIn: ["DRAFT", "CANCELLED"] } }, orderBy: { createdAt: "desc" }, take: 3000, select: { createdAt: true, totalAmount: true, currency: true, status: true, expectedDelivery: true, requisition: { select: { category: true } }, receipts: { where: { voidedAt: null }, select: { receivedAt: true }, orderBy: { receivedAt: "desc" }, take: 1 } } }) : [],
    invoicing ? prisma.invoice.findMany({ where: theirs, take: 3000, orderBy: { invoiceDate: "desc" }, select: { totalAmount: true, currency: true, status: true, overridden: true, invoiceDate: true, dueDate: true, paidAt: true } }) : [],
    showIn(organization.id),
  ]);

  // With third-party risk switched on, the detail is in their risk file and this page points to it.
  const file = insight && hasTprm(organization) && (profile.role === "PROCUREMENT" || profile.role === "ADMIN") ? `/risk/${s.id}` : null;
  const rounds = file ? await prisma.riskAssessment.findMany({ where: { supplierId: s.id, status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" }, take: 4, select: { status: true, dueDate: true, createdById: true, decision: true, decidedAt: true } }) : [];
  const assessed = file ? standing(rounds.find(a => OPEN.includes(a.status)), rounds.find(a => a.status === "DECIDED")) : null, doubt = assessed && (assessed.key !== "decided" || assessed.tone === "bad");
  const checklist = computeChecklist({ supplier: s, profile: s.onboardingProfile, documents: s.documents, questions: (pending ? asked : []).map(q => ({ fieldKey: q.fieldKey, name: q.name, required: q.required })), answers: s.customFieldAnswers as Record<string, unknown> | null });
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
  const o = s.onboardingProfile, lines = (...x: (string | null | undefined)[]) => x.filter(Boolean).join(", "), SENT_BY = { EMAIL: "Email", CXML: "cXML, straight to their system", MANUAL: "Hand, outside the platform" };
  const registered = lines(o?.regAddressLine1, o?.regCity, o?.regState, o?.regPostal), owned = lines(o?.womenOwned && "Women-owned" || null, o?.minorityOwned && "Minority-owned" || null, o?.smallBusiness && "Small business" || null, s.diversityStatus);
  const given = (s.customFieldAnswers ?? {}) as Record<string, unknown>, answered: [string, string][] = rights.insight ? asked.flatMap(q => { const v = given[q.fieldKey], t = Array.isArray(v) ? v.join(", ") : v === true ? "Yes" : v === false ? "No" : v == null ? "" : String(v); return t ? [[q.name, t] as [string, string]] : []; }) : [];
  const groups: { title: string; rows: [string, ReactNode][] }[] = [
    { title: "Company", rows: [
      ...(rights.insight ? [["Legal name", o?.legalName], ["Type of business", o?.businessType]] as [string, ReactNode][] : []), ["Website", s.website && /^https?:\/\//i.test(s.website) ? <a key="w" href={s.website} target="_blank" rel="noreferrer noopener" className="text-brand underline-offset-2 hover:underline">{s.website.replace(/^https?:\/\//i, "").replace(/\/$/, "")}</a> : s.website],
      ["Address", lines(s.addressLine1, s.addressLine2, s.city, s.state, s.postalCode, s.country)], ...(registered ? [["Registered at", registered] as [string, ReactNode]] : []), ...(s.description ? [["What they do", s.description] as [string, ReactNode]] : []), ...(owned ? [["Ownership", owned] as [string, ReactNode]] : []), ...(s.certifications.length ? [["Certificates", s.certifications.join(", ")] as [string, ReactNode]] : []),
    ] },
    { title: "How we sort them", rows: [["Category", lines(s.category, s.subcategory)], ["Tier", s.tier], ["Group", s.groupName], ["Cost centre", s.costCenter], ["Tags", s.tags.join(", ")], ["Looked after by", s.assignedUser?.name]] },
    { title: "Ordering and payment", rows: [["Payment terms", s.paymentTerms], ["Currency", s.currency], ["Orders are sent by", SENT_BY[s.poTransmissionMethod ?? "EMAIL"]], ...(manage ? [["Bank account", shownAccount], ...(erp > 0 || inErp ? [["In the ERP", inErp ?? "Not sent"]] : []), ...inOthers.map(l => [`In ${l.integration.name}`, l.status === "SENT" ? `Yes${l.externalId && l.externalId !== s.name ? `, as ${l.externalId}` : ""}` : l.externalId ? "Yes, but the last update didn't get through" : l.error ? "The last attempt failed" : "On its way"])] as [string, ReactNode][] : [])] },
    ...(rights.insight ? [{ title: "Tax and registration", rows: [["Tax ID", s.taxId ?? o?.gstNumber ?? o?.taxIdValue ?? o?.panNumber], ...(o?.gstNumber ? [["GST number", o.gstNumber]] : []), ...(o?.panNumber ? [["PAN", o.panNumber]] : []), ...(o?.msmeNumber ? [["MSME number", o.msmeNumber]] : []), ["D-U-N-S number", s.dunsNumber]] as [string, ReactNode][] }] : []),
    { title: "How they came on board", rows: [["Asked for by", s.requestedBy?.name], ["Why we need them", s.businessJustification], ["Added", day(s.createdAt)], ["Approved", s.approvedAt ? day(s.approvedAt) : pending ? "Not yet" : null], ...(s.notes && manage ? [["Notes", s.notes] as [string, ReactNode]] : [])] },
    ...(answered.length ? [{ title: "Their answers", rows: answered }] : []),
  ];

  const inShown = <T extends { totalAmount: unknown; currency: string }>(x: T[]) => x.flatMap(v => { const amount = convert(Number(v.totalAmount), v.currency, show.currency, show.rates); return amount === null ? [] : [{ ...v, amount }]; });
  const p = sight.spend ? performance(inShown(placed).map(x => ({ at: x.createdAt, amount: x.amount, status: x.status, due: x.expectedDelivery, arrived: x.status === "RECEIVED" || x.status === "CLOSED" ? x.receipts[0]?.receivedAt ?? null : null, category: x.requisition?.category ?? s.category })), inShown(billed).map(x => ({ amount: x.amount, at: x.invoiceDate, due: x.dueDate, paid: x.paidAt, status: x.status, overridden: x.overridden })), now) : null;
  const converted = placed.some(x => x.currency !== show.currency), change = p && changeWords(p.year, p.before), most = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const figures: KeyFigure[] = !p || (placed.length === 0 && billed.length === 0) ? [] : [
    { label: "Ordered in 12 months", value: moneyShort(p.year, show.currency), note: change ? change.charAt(0).toUpperCase() + change.slice(1) : p.average ? `${moneyShort(p.average, show.currency)} an order` : "Nothing this year" },
    { label: "Open orders", value: String(p.open.count), note: p.open.late ? `${p.open.late} late` : p.open.count ? `Worth ${moneyShort(p.open.value, show.currency)}` : "Nothing on its way", warn: p.open.late > 0, href: `/suppliers/${s.id}?tab=orders` },
    { label: "Delivered on time", value: p.onTime ? `${p.onTime.pct}%` : "No data", note: p.onTime ? `Of ${most(p.onTime.of, "delivery").replace("deliverys", "deliveries")} with a date` : "Once deliveries are recorded" },
    ...(invoicing ? [{ label: "Invoices that matched", value: p.clean ? `${p.clean.pct}%` : "No data", note: p.clean ? `Of ${most(p.clean.of, "invoice")} checked` : "Once invoices are checked" }, { label: "To pay", value: moneyShort(p.toPay.value, show.currency), note: p.toPay.overdue ? `${p.toPay.overdue} overdue` : p.toPay.count ? most(p.toPay.count, "invoice") : p.payDays !== null ? `Usually paid in ${most(p.payDays, "day")}` : "Nothing waiting", warn: p.toPay.overdue > 0, href: `/suppliers/${s.id}?tab=invoices` }] : []),
  ];
  const newest = new Map<string, Date | null>(); for (const d of s.documents) if (d.status !== "REJECTED" && !newest.has(d.type)) newest.set(d.type, d.expiryDate);
  const todo = nextFor({ ...s, nextReassessmentDue: insight ? s.nextReassessmentDue : null, findings: open, documents: insight ? [...newest].flatMap(([type, expires]) => (expires ? [{ label: DOC_TYPE_LABELS[type] ?? "A document", expires }] : [])) : [], contracts: contracts.flatMap(c => (c.status === "ACTIVE" && c.endDate ? [{ endDate: c.endDate, autoRenew: c.autoRenew }] : [])) }, risk, now);
  const glance = ([["Payment terms", s.paymentTerms], ["Orders are sent by", { EMAIL: "Email", CXML: "cXML", MANUAL: "Hand" }[s.poTransmissionMethod ?? "EMAIL"]], ["Tier", s.tier], ["Group", s.groupName], ["With us since", s.approvedAt ? day(s.approvedAt) : null], ["Website", s.website?.replace(/^https?:\/\//i, "").replace(/\/$/, "")]] as [string, string | null | undefined][]).filter(([, v]) => v);
  const form = Object.fromEntries(["name", "category", "contactName", "contactEmail", "contactPhone", "website", "addressLine1", "addressLine2", "city", "state", "postalCode", "country", "taxId", "tier", "groupName", "costCenter", "paymentTerms", "currency", "cxmlEndpoint", "assignedUserId"].map(k => [k, (s[k as keyof typeof s] as string | null) ?? ""]).concat([["tags", s.tags.join(", ")]]));
  const suggested = await sortingInUse(organization.id);
  // Accounts given for their sites are approved together with the supplier, so whoever approves sees them too.
  const siteAccounts = waiting.map(a => `${a.site}: ${accountText(a)}`).join("; "), shownAccounts = [shownAccount, siteAccounts].filter(Boolean).join("; ") || null;
  const sums = (x: Sum[]) => x.map(v => whole(v.amount, v.currency)).join(" + "), all = bySite ? addSums([...bySite.values()].flat()) : [], unplaced = bySite?.get(null);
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

  const tabs: { key: string; label: string; count?: number }[] = [
    { key: "overview", label: "Overview" }, { key: "company", label: "Details" }, { key: "orders", label: "Orders", count: orderCount }, ...(invoicing ? [{ key: "invoices", label: "Invoices", count: invoiceCount }] : []), ...(contracting ? [{ key: "contracts", label: "Contracts", count: contracts.length }] : []),
    ...(sites.length > 1 || rights.edit ? [{ key: "sites", label: "Sites", count: sites.length > 1 ? sites.length : undefined }] : []), ...(insight && (docs.length > 0 || rights.work) ? [{ key: "documents", label: "Documents", count: docs.length }] : []), ...(insight && !file ? [{ key: "risk", label: "Risk", count: open.length }] : []), ...(manage ? [{ key: "activity", label: "Activity" }] : []),
  ], tab = tabs.find(t => t.key === query.tab)?.key ?? "overview";
  const contactsShown = [{ id: "main", name: s.contactName, title: null as string | null, email: s.contactEmail, phone: s.contactPhone }, ...s.contacts.filter(c => c.email !== s.contactEmail)].filter(c => c.name || c.email || c.phone);
  return (
    <div className="max-w-[80rem] px-4 py-8 md:px-8">
      <header className={`p-5 md:p-6 ${box}`}>
        <div className="flex items-start gap-4 md:gap-5">
          <span className="max-sm:hidden"><Monogram name={s.name} large /></span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2"><SupplierStatusPill status={s.status} />{insight && <RiskPill level={s.riskLevel} />}{s.preferred && <TonePill label="Preferred" tone="good" />}</div>
            <h1 className="mt-2 break-words text-2xl font-semibold text-gray-900">{s.name}</h1>
            <p className="mt-1 break-words text-sm text-gray-500">{[s.code, s.category, [s.city, s.country].filter(Boolean).join(", "), s.assignedUser && `Looked after by ${s.assignedUser.name}`].filter(Boolean).join(" · ")}</p>
            <p className="mt-2 break-words text-sm text-gray-700">{supplierHeadline(s, state)}</p>
          </div>
        </div>
        {rights.edit && <div className="mt-5 border-t border-gray-100 pt-4"><div className="flex flex-wrap items-start gap-2.5">
            <EditSupplier id={s.id} people={people} suggested={suggested} start={{ ...form, poTransmissionMethod: s.poTransmissionMethod ?? "EMAIL", preferred: s.preferred } as SupplierForm} />
            {erp > 0 && s.status === "ACTIVE" && <SyncSupplier id={s.id} synced={s.erpSyncStatus === "SYNCED"} />}
            {manage && !pending && <SupplierStanding id={s.id} name={s.name} status={s.status} approvedBefore={s.onboardingStage === "ACTIVE"} sanctions={s.sanctionsConfirmed} openOrders={openOrders} />}
          </div></div>}
      </header>

      {pending && <div className="mt-5">{pending && (manage || (rights.work && missing.length > 0)) && (
            <Panel title={!manage ? "What they still need to send" : missing.length === 0 ? (own ? "Someone else has to approve them" : "Approve this supplier?") : `${missing.length} thing${missing.length === 1 ? "" : "s"} still needed`}>
              {own && missing.length === 0 && <p className="mt-1 break-words text-sm text-gray-600">{own === "bank" ? `You entered their bank details${shownAccounts ? ` (${shownAccounts})` : ""}` : `You changed their contact email${s.contactChangedFrom ? ` from ${s.contactChangedFrom}` : ""}`}, so a second person checks {own === "bank" ? "them" : "it"} before any money goes {own === "bank" ? "there" : "to them"}. {others.length > 0 ? `${others.length > 3 ? "Anyone else in Procurement or an Admin" : either(others.map(o => o.name))} can approve.` : "Nobody else here can approve suppliers yet, so an Admin needs to add someone to Procurement first."}</p>}
              {!own && manage && s.contactChangedAt && missing.length === 0 && <p className="mt-3 break-words rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">{s.contactChangedByName ?? "A colleague"} changed their contact email {ago(s.contactChangedAt)}{s.contactChangedFrom && `, from ${s.contactChangedFrom}`}{s.contactEmail ? ` to ${s.contactEmail}` : ""}. Whoever has that address can fill in the bank details, so phone the supplier on a number you already know and confirm both{shownAccounts && ` (${shownAccounts})`}.</p>}
              {!own && manage && s.bankChangedById && missing.length === 0 && <p className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">{s.bankChangedByName ?? "A colleague"} entered their bank details{s.bankChangedAt && ` ${ago(s.bankChangedAt)}`}{shownAccounts && `: ${shownAccounts}`}. Confirm {siteAccounts ? "each account" : "the account"} with the supplier by phone, on a number you already know, before you approve.</p>}
              {!own && manage && siteAccounts && !s.bankChangedById && !s.contactChangedAt && missing.length === 0 && <p className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">Approving them also approves the bank account{waiting.length === 1 ? "" : "s"} they gave for {siteAccounts}. You can <a href={`/suppliers/${s.id}?tab=sites`} className="font-medium underline underline-offset-2">see {waiting.length === 1 ? "it" : "them"} in full</a> first.</p>}
              {manage && !own && missing.length === 0 && <p className="mt-1 text-sm text-gray-600">Once approved, people can order from them.{risk && toCheck > 0 && ` ${toCheck} document${toCheck === 1 ? " hasn't" : "s haven't"} been checked yet. You'll find ${toCheck === 1 ? "it" : "them"} under Documents.`}</p>}
              {file && manage && doubt && missing.length === 0 && <p className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">{assessed.key === "none" ? "Nobody has assessed their risk yet." : assessed.key === "decided" ? "Their risk was looked at and not accepted." : `Their risk assessment isn't finished: ${assessed.text.charAt(0).toLowerCase()}${assessed.text.slice(1)}.`} <Link href={`${file}?tab=assessment`} className="font-medium underline underline-offset-2">Open it</Link></p>}
              {advice && missing.length === 0 && <div className="mt-3 border-l-2 border-brand pl-4 text-sm"><p className="font-medium text-gray-900">{ADVICE[advice.decision]}</p><p className="mt-1 whitespace-pre-line break-words text-gray-700">{advice.reasoning}</p></div>}
              {missing.length > 0 && <Missing items={missing} />}
              {manage && missing.length > 0 && !s.contactEmail && <p className="mt-4 text-sm text-amber-800">There&apos;s no contact email, so they can&apos;t be invited. Add one under Edit details.</p>}
              {manage && <OnboardingDecision id={s.id} name={s.name} email={s.contactEmail} invited={!!s.portalInvitedAt} missing={missing.length} onboarding={risk} second={own ? others.map(o => o.name) : null} />}
            </Panel>
          )}</div>}

      <div className="mt-5"><Tabs label="About this supplier" tabs={tabs.map(t => ({ label: t.label, count: t.count, href: `/suppliers/${s.id}${t.key === "overview" ? "" : `?tab=${t.key}`}`, on: t.key === tab }))} /></div>

      <div className="mt-5">
        {tab === "overview" && (
          <div className="space-y-5">
            {figures.length > 0 && <KeyFigures label="Working with them" figures={figures} />}
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="min-w-0 space-y-5">
                {p && p.orders > 0 && <Card title="Ordered by month" note={`${whole(p.year, show.currency)} in the last 12 months, in ${p.orders} order${p.orders === 1 ? "" : "s"}`}><div className="mt-5"><Chart currency={show.currency} picks={{ category: {}, department: {} }} block={{ kind: "columns", key: "months", title: "Ordered by month", what: "What was ordered from them each month", unit: "money", series: ["Ordered"], rows: p.months.map(m => ({ label: m.label, values: [m.value] })) }} /></div>{converted && <p className="mt-3 text-xs text-gray-500">{ratesNote(show.currency, show.rates)}</p>}</Card>}
                {p && p.categories.length > 1 && <Card title="What we buy from them" note="By category, in the last 12 months"><Bars rows={p.categories.map(c => ({ name: c.name, value: whole(c.value, show.currency), note: `${c.pct < 1 ? "under 1" : Math.round(c.pct)}%`, pct: (c.value / p.categories[0].value) * 100 }))} /></Card>}
                <Card title={profile.role === "REQUESTOR" ? "Your orders with them" : "Latest orders"} action={orders.length > 0 ? <CardLink href={`/suppliers/${s.id}?tab=orders`}>{orderCount > SHORT ? `See all ${orderCount}` : "See details"}</CardLink> : undefined}>
                  {orders.length === 0 ? <p className="mt-2 text-sm text-gray-600">{pending ? "Nothing can be ordered until they're approved." : profile.role === "REQUESTOR" ? "You haven't ordered anything from them yet." : "Nothing has been ordered from them yet."}</p> : <ul className="mt-2 divide-y divide-gray-100">{orders.slice(0, SHORT).map(o => (
                    <li key={o.id}><Link href={`/purchase-orders/${o.id}`} className="-mx-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 rounded-lg px-2 py-3 text-sm hover:bg-brand-soft">
                      <span className="min-w-0"><span className="block truncate font-medium text-gray-900">{o.requisition?.title ?? o.poNumber}</span><span className="block truncate text-gray-500">{[o.requisition && o.poNumber, o.site?.name, ago(o.createdAt)].filter(Boolean).join(" · ")}</span></span>
                      <span className="text-right"><span className="block text-gray-900">{money(Number(o.totalAmount), o.currency)}</span><OrderStatusPill status={o.status} order={o} /></span>
                    </Link></li>
                  ))}</ul>}
                </Card>
              </div>
              <aside className="space-y-5">
                {sight.next && todo.some(n => n.act) && <Card title="What's next"><ul className="mt-3 space-y-2.5">{todo.filter(n => n.act).map(n => <li key={n.text} className="flex gap-2.5 text-sm text-gray-900"><AlertTriangle aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${n.tone === "bad" ? "text-red-700" : "text-amber-600"}`} />{n.text}</li>)}</ul></Card>}
                {insight && <Card title="Risk rating" action={<CardLink href={file ?? `/suppliers/${s.id}?tab=risk`}>{file ? "Open their risk file" : "See what it's based on"}</CardLink>}>
              <div className="mt-3"><RiskPill level={s.riskLevel} /></div>
              {breakdown ? (
                <>
                  <p className="mt-2 text-sm text-gray-600">{breakdown.riskScore} out of 100, where higher is riskier. {coverage(breakdown)}{breakdown.unscored.length > 0 && ", because nothing on file covers the rest"}.</p>
                </>
              ) : !s.riskLevel && <p className="mt-2 text-sm text-gray-600">{file ? "It's worked out with the daily check, or from an assessment." : manage ? <>It can be worked out now under <Link href={`/suppliers/${s.id}?tab=risk`} className="font-medium text-brand underline-offset-2 hover:underline">Risk</Link>.</> : "Procurement hasn't rated them yet."}</p>}
              {file && <><p className="mt-3 text-sm text-gray-900">{assessed!.text}</p>{open.length > 0 && <p className="text-sm text-gray-600">{open.length} problem{open.length === 1 ? "" : "s"} to fix</p>}</>}
                </Card>}
                <Card title="Good to know"><dl className="mt-3 space-y-2.5 text-sm">{glance.map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="shrink-0 text-gray-500">{k}</dt><dd className="min-w-0 break-words text-right text-gray-900">{v}</dd></div>)}</dl></Card>
                {contactsShown.length > 0 && <Card title="Who to talk to"><ul className="mt-3 space-y-4">
                {contactsShown.map(c => (
                  <li key={c.id} className="min-w-0 text-sm">
                    {c.name && <p className="font-medium text-gray-900">{c.name}{c.title && <span className="font-normal text-gray-500">, {c.title}</span>}</p>}
                    {c.email && <a href={`mailto:${c.email}`} className="block break-all text-brand underline-offset-2 hover:underline">{c.email}</a>}
                    {c.phone && <a href={`tel:${c.phone}`} className="block text-gray-600 hover:underline">{c.phone}</a>}
                  </li>
                ))}
              </ul></Card>}
                {(pending || stopped) && <Card title="Progress"><Progress items={supplierJourney(s, state)} /></Card>}
              </aside>
            </div>
          </div>
        )}

        {tab === "company" && (
          <div className="gap-5 lg:columns-2">{groups.map(g => <div key={g.title} className="mb-5 break-inside-avoid"><FieldGroup title={g.title} rows={g.rows} /></div>)}</div>
        )}

        {tab === "orders" && (orders.length === 0 ? <Nothing>{profile.role === "REQUESTOR" ? "You haven't ordered anything from them yet." : "Nothing has been ordered from them yet."}</Nothing> : (
          <Listing heads={["Order", "For", "Placed", "Expected", "Status", "Amount"]} more={orderCount > LONG ? `Showing the latest ${LONG} of ${orderCount}.` : undefined} rows={orders.map(o => ({ key: o.id, href: `/purchase-orders/${o.id}`, cells: [o.poNumber, [o.requisition?.title, o.site?.name].filter(Boolean).join(", ") || "Ordered directly", day(o.createdAt), o.expectedDelivery ? <span key="d" className={(LIVE_ORDER as readonly string[]).includes(o.status) && o.expectedDelivery.getTime() + 864e5 < now.getTime() ? "font-medium text-red-700" : ""}>{day(o.expectedDelivery)}</span> : "No date", <OrderStatusPill key="s" status={o.status} order={o} />, money(Number(o.totalAmount), o.currency)] }))} />
        ))}

        {tab === "invoices" && (invoices.length === 0 ? <Nothing>No invoices from them yet.</Nothing> : (
          <Listing heads={["Invoice", "For order", "Dated", "Due", "Status", "Amount"]} more={invoiceCount > LONG ? `Showing the latest ${LONG} of ${invoiceCount}.` : undefined} rows={invoices.map(x => ({ key: x.id, href: `/invoices/${x.id}`, cells: [x.invoiceNumber, x.purchaseOrder?.poNumber ?? "No order", day(x.invoiceDate), x.dueDate ? <span key="d" className={!["PAID", "REJECTED"].includes(x.status) && x.dueDate < now ? "font-medium text-red-700" : ""}>{day(x.dueDate)}</span> : "No date", <InvoiceStatusPill key="s" status={x.status} />, money(Number(x.totalAmount), x.currency)] }))} />
        ))}

        {tab === "contracts" && (contracts.length === 0 ? <Nothing>No contracts with them yet. <Link href="/contracts/new" className="text-brand underline-offset-2 hover:underline">Start one</Link></Nothing> : (
          <Listing heads={["Contract", "Number", "Starts", "Ends", "Status", "Value"]} rows={contracts.map(c => ({ key: c.id, href: `/contracts/${c.id}`, cells: [c.title, c.contractNumber, c.startDate ? day(c.startDate) : "No date", c.endDate ? day(c.endDate) : "Open-ended", <ContractStatusPill key="s" status={c.status} />, c.value === null ? "Not set" : money(Number(c.value), c.currency)] }))} />
        ))}

        {tab === "sites" && <div className={`p-5 ${box}`}><SupplierSites supplierId={s.id} name={s.name} sites={sites} country={s.country ?? ""} edit={rights.edit} manage={manage} unplaced={unplaced ? sums(unplaced) : null} usual={{ email: s.contactEmail ?? "", method: s.poTransmissionMethod ?? "EMAIL", terms: s.paymentTerms ?? "", currency: s.currency ?? "" }} /></div>}

        {tab === "documents" && <div className={`p-5 ${box}`}><Heading>Documents</Heading><SupplierDocuments supplierId={s.id} country={s.country} docs={docs} manage={manage} work={rights.work} /></div>}

        {tab === "risk" && <div className={`p-5 ${box}`}><section id="risk" className="scroll-mt-28">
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
            </section></div>}

        {tab === "activity" && <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]"><ActivityLog key={s.updatedAt.getTime()} entity="SUPPLIER" entityId={s.id} title="Activity" limit={50} /><Card title="Progress"><Progress items={supplierJourney(s, state)} /></Card></div>}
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

const Nothing = ({ children }: { children: ReactNode }) => <p className={`px-6 py-12 text-center text-sm text-gray-600 ${box}`}>{children}</p>;
/** Records in rows, the amount last. On a phone each becomes two lines. The whole row opens the record. */
function Listing({ heads, rows, more }: { heads: string[]; rows: { key: string; href: string; cells: ReactNode[] }[]; more?: string }) {
  const last = heads.length - 1, hide = (i: number) => (i === 2 || i === 3 ? "hidden md:table-cell" : i === 1 ? "hidden sm:table-cell" : "");
  return (
    <>
      <div className={`overflow-x-auto ${box}`}>
        <table className="w-full border-collapse">
          <thead><tr className="border-b border-gray-200 bg-canvas">{heads.map((h, i) => <th key={h} scope="col" className={`${th} ${i === last ? "!text-right" : ""} ${hide(i)}`}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-gray-100">{rows.map(r => <tr key={r.key} className="relative transition-colors hover:bg-brand-soft">{r.cells.map((c, i) => <td key={i} className={`${td} ${i === last ? "whitespace-nowrap text-right font-medium text-gray-900" : i === 1 ? "max-w-80 truncate" : ""} ${hide(i)}`}>{i === 0 ? <Link href={r.href} className="font-medium text-gray-900 outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand">{c}</Link> : c}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {more && <p className="mt-3 text-xs text-gray-500">{more}</p>}
    </>
  );
}
