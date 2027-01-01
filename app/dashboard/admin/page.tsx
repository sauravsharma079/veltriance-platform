import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Catalogs, type CatalogRow } from "@/components/settings/Catalogs";
import { notNow, SOURCE } from "@/lib/catalog-sites";
import { siteChoices } from "@/lib/supplier-sites-server";
import { Codes } from "@/components/settings/Codes";
import { WorkspaceForm } from "@/components/settings/General";
import { Lists } from "@/components/settings/Lists";
import { People } from "@/components/settings/People";
import { Questions, type Question } from "@/components/settings/Questions";
import { Rules } from "@/components/settings/Rules";
import { Head } from "@/components/settings/parts";
import { RULE_MODULES } from "@/lib/approval-rule-schema";
import { day } from "@/lib/format";
import { workspaceCurrency } from "@/lib/intake/assist";
import { MODULE_CATALOG, planLabel, type LicenseModuleKey } from "@/lib/license-catalog";
import { isLicenseExpired, seatUsage } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { LISTS, accessOf, type StepKey } from "@/lib/settings-words";
import { getCurrentUser } from "@/lib/supabase/server";
import { mergeUnits } from "@/lib/units";

export const metadata: Metadata = { title: "Workspace settings" };

const TABS = { general: "General", people: "People", rules: "Approval rules", questions: "Questions", lists: "Lists", codes: "Account codes", catalogs: "Catalogs" } as const;
type Tab = keyof typeof TABS;
type Workspace = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>["organization"];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const labels = async (organizationId: string, type: string) => (await prisma.lookup.findMany({ where: { organizationId, type, active: true }, orderBy: [{ sortOrder: "asc" }, { label: "asc" }], select: { label: true } })).map(l => l.label);

export default async function WorkspacePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  const { profile, organization: org } = result;
  if (profile.role !== "ADMIN") redirect("/dashboard");
  const q = await searchParams, asked = one(q.tab) ?? "", tab: Tab = Object.hasOwn(TABS, asked) ? (asked as Tab) : "general";
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">Workspace</h1>
      <div className="mt-6 gap-10 md:grid md:grid-cols-[11rem_minmax(0,1fr)]">
        <nav aria-label="Workspace settings" className="-mx-4 mb-6 overflow-x-auto px-4 md:mx-0 md:mb-0 md:overflow-visible md:px-0">
          <ul className="flex gap-1 md:sticky md:top-32 md:flex-col">{(Object.keys(TABS) as Tab[]).map(t => <li key={t}><Link href={`/dashboard/admin?tab=${t}`} aria-current={t === tab ? "page" : undefined} className={`block whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${t === tab ? "bg-brand-soft text-brand" : "text-gray-600 hover:text-gray-900"}`}>{TABS[t]}</Link></li>)}</ul>
        </nav>
        <div className="min-w-0 max-w-3xl">
          {tab === "general" && <GeneralTab org={org} />}
          {tab === "people" && <PeopleTab org={org} me={profile.id} />}
          {tab === "rules" && <RulesTab org={org} />}
          {tab === "questions" && <QuestionsTab org={org} />}
          {tab === "lists" && <ListsTab org={org} list={one(q.list)} />}
          {tab === "codes" && <CodesTab org={org} />}
          {tab === "catalogs" && <CatalogsTab org={org} opened={one(q.catalog)} />}
        </div>
      </div>
    </div>
  );
}

async function GeneralTab({ org }: { org: Workspace }) {
  const seats = await seatUsage(org.id), over = isLicenseExpired(org), trial = org.plan === "TRIAL";
  const facts = [
    { k: "Address", v: `${org.slug}.${(process.env.NEXT_PUBLIC_ROOT_DOMAIN || "app.veltriance.com").replace(/^https?:\/\//, "")}` },
    { k: "Plan", v: planLabel(org.plan) },
    { k: "Includes", v: org.licensedModules.map(m => MODULE_CATALOG[m as LicenseModuleKey].label).join(", ") || "Nothing yet" },
    ...(org.licenseExpiresAt ? [{ k: `${trial ? "Trial" : "Licence"} ${over ? "ended" : "ends"}`, v: day(org.licenseExpiresAt) }] : []),
    { k: "Seats", v: seats.limit === null ? `${seats.used} in use, no limit` : `${seats.used} of ${seats.limit} in use` },
  ];
  return (
    <section>
      <Head title="General" />
      <WorkspaceForm name={org.name} reminderDays={Math.max(1, Math.round(org.approvalReminderHours / 24))} escalationDays={Math.max(1, Math.round(org.approvalEscalationHours / 24))} />
      <h2 className="mb-3 mt-10 text-lg font-semibold text-gray-900">Your plan</h2>
      <dl className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">{facts.map(f => <div key={f.k} className="px-5 py-3 text-sm sm:flex sm:gap-6"><dt className="w-32 shrink-0 text-gray-600">{f.k}</dt><dd className="min-w-0 break-words text-gray-900">{f.v}</dd></div>)}</dl>
      <p className="mt-3 text-sm text-gray-600">To change your plan or add seats, write to info@veltriance.com.</p>
    </section>
  );
}

async function PeopleTab({ org, me }: { org: Workspace; me: string }) {
  const [users, seats, departments, costCentres] = await Promise.all([
    prisma.user.findMany({ where: { organizationId: org.id }, orderBy: { name: "asc" }, select: { id: true, name: true, email: true, role: true, authId: true, inviteStatus: true, invitedAt: true, jobTitle: true, department: true, managerId: true, employeeId: true, costCenter: true, businessUnit: true, addressLine1: true, city: true, state: true, postalCode: true, country: true } }),
    seatUsage(org.id), labels(org.id, "DEPARTMENT"), labels(org.id, "COST_CENTER"),
  ]);
  return <People me={me} seats={{ used: seats.used, limit: seats.limit }} costCentres={costCentres} departments={[...new Set([...departments, ...users.flatMap(u => (u.department ? [u.department] : []))])]} people={users.map(({ authId, inviteStatus, invitedAt, ...u }) => ({ ...u, access: accessOf({ authId, inviteStatus, invitedAt }) }))} />;
}

async function RulesTab({ org }: { org: Workspace }) {
  const [rules, users, categories, departments] = await Promise.all([
    prisma.approvalRule.findMany({ where: { organizationId: org.id }, orderBy: [{ priority: "asc" }, { createdAt: "asc" }], include: { steps: { orderBy: [{ sequence: "asc" }, { stepLabel: "asc" }] } } }),
    prisma.user.findMany({ where: { organizationId: org.id }, orderBy: { name: "asc" }, select: { id: true, name: true, department: true, inviteStatus: true } }),
    labels(org.id, "CATEGORY"), labels(org.id, "DEPARTMENT"),
  ]);
  return <Rules people={users.map(u => ({ id: u.id, name: u.name, here: u.inviteStatus !== "INACTIVE" }))} categories={categories} departments={[...new Set([...departments, ...users.flatMap(u => (u.department ? [u.department] : []))])]}
    rules={rules.map(r => ({ id: r.id, name: r.name, active: r.active, applies: RULE_MODULES.includes(r.module), minAmount: r.minAmount === null ? null : Number(r.minAmount), maxAmount: r.maxAmount === null ? null : Number(r.maxAmount), category: r.category, department: r.department,
      steps: r.steps.map((s, i) => ({ beside: i > 0 && s.sequence === r.steps[i - 1].sequence, stepType: s.stepType as StepKey, stepLabel: s.stepLabel, approverUserIds: s.approverUserIds.length ? s.approverUserIds : s.assignedUserId ? [s.assignedUserId] : [], approverMode: s.approverMode === "ALL" ? "ALL" as const : "ANY" as const })) }))} />;
}

async function QuestionsTab({ org }: { org: Workspace }) {
  const [fields, categories] = await Promise.all([prisma.customField.findMany({ where: { organizationId: org.id, entity: { in: ["REQUISITION", "SUPPLIER"] } }, orderBy: { sortOrder: "asc" } }), labels(org.id, "CATEGORY")]);
  return <Questions categories={categories} questions={fields.map(f => ({ id: f.id, entity: f.entity as Question["entity"], name: f.name, fieldType: f.fieldType, required: f.required, active: f.active, options: f.options, categories: f.categories, helpText: f.helpText, conditional: !!f.conditions && Object.keys(f.conditions).length > 0 }))} />;
}

async function ListsTab({ org, list }: { org: Workspace; list?: string }) {
  const counts = await prisma.lookup.groupBy({ by: ["type"], where: { organizationId: org.id }, _count: true }), found = new Map(counts.map(c => [c.type, c._count]));
  const wanted = list && /^[A-Z0-9_]{2,40}$/.test(list) ? list : "CATEGORY";
  const types = [...new Set([...Object.keys(LISTS), ...[...found.keys()].sort(), wanted])];
  const entries = await prisma.lookup.findMany({ where: { organizationId: org.id, type: wanted }, orderBy: [{ sortOrder: "asc" }, { label: "asc" }], select: { id: true, code: true, label: true, parentCode: true } });
  return <Lists types={types.map(type => ({ type, count: found.get(type) ?? 0 }))} list={wanted} entries={entries} />;
}

async function CodesTab({ org }: { org: Workspace }) {
  const active = { where: { isActive: true } };
  const [charts, types, currency] = await Promise.all([
    prisma.chartOfAccount.findMany({ where: { organizationId: org.id }, orderBy: { name: "asc" }, include: { segments: { orderBy: { position: "asc" }, include: { _count: { select: { values: active } }, values: { ...active, orderBy: { code: "asc" }, take: 500, select: { id: true, code: true, description: true } } } } } }),
    prisma.lookup.groupBy({ by: ["type"], where: { organizationId: org.id, active: true }, orderBy: { type: "asc" }, _count: true }), workspaceCurrency(org.id),
  ]);
  return <Codes currency={currency} lists={types.map(t => t.type)} charts={charts.map(c => ({ id: c.id, name: c.name, code: c.code, currency: c.currency, companyCode: c.companyCode, isActive: c.isActive, parts: c.segments.map(s => ({ id: s.id, name: s.name, isRequired: s.isRequired, linkedLookupType: s.linkedLookupType, count: s.linkedLookupType ? types.find(t => t.type === s.linkedLookupType)?._count ?? 0 : s._count.values, values: s.values })) }))} />;
}

async function CatalogsTab({ org, opened }: { org: Workspace; opened?: string }) {
  const [catalogs, suppliers, sites, categories, units, currency] = await Promise.all([
    prisma.catalog.findMany({ where: { organizationId: org.id }, orderBy: { name: "asc" }, include: { ...SOURCE, _count: { select: { items: true } } } }),
    prisma.supplier.findMany({ where: { organizationId: org.id, status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true } }), siteChoices(org.id, false),
    labels(org.id, "CATEGORY"), prisma.lookup.findMany({ where: { organizationId: org.id, type: "UNIT_OF_MEASURE", active: true }, select: { code: true, label: true } }), workspaceCurrency(org.id),
  ]);
  const open = catalogs.find(c => c.id === opened) ?? null, items = open ? await prisma.catalogItem.findMany({ where: { catalogId: open.id }, orderBy: { name: "asc" }, take: 500, include: SOURCE }) : [];
  // The shared secret stays on the server. The page only learns whether there is one.
  const row = (c: (typeof catalogs)[number]): CatalogRow => ({ id: c.id, name: c.name, type: c.type, active: c.status === "ACTIVE", description: c.description, supplierId: c.supplierId, supplier: c.supplier?.name ?? null, siteId: c.siteId, site: c.site?.name ?? null, stopped: notNow(c), items: c._count.items, hasSecret: !!c.cxmlSharedSecret, connection: { punchoutUrl: c.punchoutUrl, cxmlFromIdentity: c.cxmlFromIdentity, cxmlToIdentity: c.cxmlToIdentity, cxmlFromDomain: c.cxmlFromDomain, cxmlToDomain: c.cxmlToDomain, cxmlSenderDomain: c.cxmlSenderDomain, cxmlSenderIdentity: c.cxmlSenderIdentity } });
  return <Catalogs catalogs={catalogs.map(row)} opened={open?.id ?? null} suppliers={suppliers} sites={sites} categories={categories} units={mergeUnits(units)} currency={currency}
    items={items.map(i => ({ id: i.id, sku: i.sku, name: i.name, description: i.description, unitPrice: Number(i.unitPrice), currency: i.currency, category: i.category, itemType: i.itemType === "SERVICES" ? "SERVICES" as const : "GOODS" as const, supplierId: i.supplierId, supplier: i.supplier?.name ?? null, siteId: i.siteId, site: i.site?.name ?? null, stopped: notNow(i), unit: i.unit, leadDays: i.leadDays, active: i.active }))} />;
}
