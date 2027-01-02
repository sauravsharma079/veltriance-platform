import { Prisma } from "@prisma/client";
import { addressesOf } from "@/lib/own-address";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Catalogs, type CatalogRow } from "@/components/settings/Catalogs";
import { notNow, SOURCE } from "@/lib/catalog-sites";
import { siteChoices } from "@/lib/supplier-sites-server";
import { Codes } from "@/components/settings/Codes";
import type { Choices } from "@/components/settings/Conditions";
import { Groups } from "@/components/settings/Groups";
import type { Team } from "@/components/settings/Who";
import { WorkspaceForm } from "@/components/settings/General";
import { Lists } from "@/components/settings/Lists";
import { People } from "@/components/settings/People";
import { Questions, type Question } from "@/components/settings/Questions";
import { Rules } from "@/components/settings/Rules";
import { Head } from "@/components/settings/parts";
import { chartsFor } from "@/lib/account-codes-server";
import { isCentre, plainLabel } from "@/lib/account-codes";
import { RULE_KINDS, RULE_MODULES, type RuleKind } from "@/lib/approval-rule-schema";
import { readReviewers } from "@/lib/code-reviewers";
import { codeValue, FIXED, readConditions } from "@/lib/rule-conditions";
import { day } from "@/lib/format";
import { defaultRouteWords } from "@/lib/default-route";
import { workspaceCurrency } from "@/lib/intake/assist";
import { MODULE_CATALOG, planLabel, type LicenseModuleKey } from "@/lib/license-catalog";
import { isLicenseExpired, seatUsage } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { LISTS, accessOf, type StepKey } from "@/lib/settings-words";
import { getCurrentUser } from "@/lib/supabase/server";
import { mergeUnits } from "@/lib/units";

export const metadata: Metadata = { title: "Workspace settings" };

const TABS = { general: "General", people: "People", groups: "Approval groups", rules: "Approval rules", questions: "Questions", lists: "Lists", codes: "Chart of accounts", catalogs: "Catalogs" } as const;
type Tab = keyof typeof TABS;
type Workspace = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>["organization"];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const labels = async (organizationId: string, type: string) => (await prisma.lookup.findMany({ where: { organizationId, type, active: true }, orderBy: [{ sortOrder: "asc" }, { label: "asc" }], select: { label: true } })).map(l => l.label);

export default async function WorkspacePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  const { profile, organization: org } = result;
  if (profile.role !== "ADMIN") redirect("/home");
  const q = await searchParams, asked = one(q.tab) ?? "", tab: Tab = Object.hasOwn(TABS, asked) ? (asked as Tab) : "general";
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">Workspace</h1>
      <div className="mt-6 gap-10 md:grid md:grid-cols-[11rem_minmax(0,1fr)]">
        <nav aria-label="Workspace settings" className="-mx-4 mb-6 overflow-x-auto px-4 md:mx-0 md:mb-0 md:overflow-visible md:px-0">
          <ul className="flex gap-1 md:sticky md:top-32 md:flex-col">{(Object.keys(TABS) as Tab[]).map(t => <li key={t}><Link href={`/settings?tab=${t}`} aria-current={t === tab ? "page" : undefined} className={`block whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${t === tab ? "bg-brand-soft text-brand" : "text-gray-600 hover:text-gray-900"}`}>{TABS[t]}</Link></li>)}</ul>
        </nav>
        <div className="min-w-0 max-w-3xl">
          {tab === "general" && <GeneralTab org={org} />}
          {tab === "people" && <PeopleTab org={org} me={profile.id} />}
          {tab === "groups" && <GroupsTab org={org} />}
          {tab === "rules" && <RulesTab org={org} kind={one(q.kind)} />}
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
  const [seats, address] = await Promise.all([seatUsage(org.id), addressesOf(org.slug)]), over = isLicenseExpired(org), trial = org.plan === "TRIAL";
  const facts = [
    { k: "Sign in at", v: address.own ? `${address.own} or ${address.shared}` : address.shared },
    { k: "Plan", v: planLabel(org.plan) },
    { k: "Includes", v: org.licensedModules.map(m => MODULE_CATALOG[m as LicenseModuleKey].label).join(", ") || "Nothing yet" },
    ...(org.licenseExpiresAt ? [{ k: `${trial ? "Trial" : "Licence"} ${over ? "ended" : "ends"}`, v: day(org.licenseExpiresAt) }] : []),
    { k: "Seats", v: seats.limit === null ? `${seats.used} in use, no limit` : `${seats.used} of ${seats.limit} in use` },
  ];
  return (
    <section>
      <Head title="General" />
      <WorkspaceForm name={org.name} currency={org.reportingCurrency} reminderDays={Math.max(1, Math.round(org.approvalReminderHours / 24))} escalationDays={Math.max(1, Math.round(org.approvalEscalationHours / 24))} />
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

/** Everyone and every group that can be named to approve, review or be told something. */
async function teamOf(organizationId: string): Promise<Team> {
  const [users, groups] = await Promise.all([
    prisma.user.findMany({ where: { organizationId }, orderBy: { name: "asc" }, select: { id: true, name: true, inviteStatus: true } }),
    prisma.approvalGroup.findMany({ where: { organizationId }, orderBy: { name: "asc" }, select: { id: true, name: true, description: true, members: { select: { userId: true } } } }),
  ]);
  return { people: users.map(u => ({ id: u.id, name: u.name, here: u.inviteStatus !== "INACTIVE" })), groups: groups.map(({ members, ...g }) => ({ ...g, people: members.map(m => m.userId) })) };
}

async function GroupsTab({ org }: { org: Workspace }) {
  const [team, rules, lists, charts, values] = await Promise.all([
    teamOf(org.id),
    prisma.approvalRule.findMany({ where: { organizationId: org.id }, select: { watcherGroupIds: true, steps: { select: { approverGroupIds: true } } } }),
    prisma.lookup.findMany({ where: { organizationId: org.id, reviewers: { not: Prisma.DbNull } }, select: { reviewers: true } }),
    prisma.chartOfAccount.findMany({ where: { organizationId: org.id, reviewers: { not: Prisma.DbNull } }, select: { reviewers: true } }),
    prisma.coaSegmentValue.findMany({ where: { isActive: true, segment: { chartOfAccount: { organizationId: org.id } }, reviewers: { not: Prisma.DbNull } }, select: { reviewers: true } }),
  ]);
  const places = [...rules.map(r => [...r.watcherGroupIds, ...r.steps.flatMap(s => s.approverGroupIds)]), ...[...lists, ...charts, ...values].map(x => Object.values(readReviewers(x.reviewers) ?? {}).flatMap(n => n.groups))];
  return <Groups people={team.people} groups={team.groups.map(g => ({ ...g, usedBy: places.filter(ids => ids.includes(g.id)).length }))} />;
}

async function RulesTab({ org, kind }: { org: Workspace; kind?: string }) {
  const [rules, team, users, lists, suppliers, charts, currency] = await Promise.all([
    prisma.approvalRule.findMany({ where: { organizationId: org.id }, orderBy: [{ priority: "asc" }, { createdAt: "asc" }], include: { steps: { orderBy: [{ sequence: "asc" }, { stepLabel: "asc" }] } } }),
    teamOf(org.id), prisma.user.findMany({ where: { organizationId: org.id, department: { not: null } }, select: { department: true }, distinct: ["department"] }),
    Promise.all([labels(org.id, "CATEGORY"), labels(org.id, "DEPARTMENT"), labels(org.id, "COST_CENTER")]),
    prisma.supplier.findMany({ where: { organizationId: org.id, status: { not: "INACTIVE" } }, orderBy: { name: "asc" }, select: { id: true, name: true } }), chartsFor(org.id), workspaceCurrency(org.id),
  ]);
  const used = new Set(rules.flatMap(r => readConditions(r.conditions)?.filter(c => c.field === "currency").flatMap(c => c.values) ?? []));
  const plain = (all: string[]) => [...new Set(all.filter(Boolean))].map(v => ({ value: v, label: v }));
  const choices: Choices = {
    charts: charts.map(c => ({ id: c.id, name: c.name, parts: c.parts.filter(p => p.options.length > 0).map(p => ({ position: p.position, name: p.name, centre: isCentre(p), options: p.options.map(o => ({ code: o.code, label: plainLabel(o) })) })) })),
    supplier: suppliers.map(s => ({ value: s.id, label: s.name })), chart: charts.map(c => ({ value: c.id, label: c.name })),
    code: charts.flatMap(c => c.parts.flatMap(p => p.options.map(o => ({ value: codeValue(c.id, p.position, o.code), label: `${o.code} ${plainLabel(o)} (${p.name}${charts.length > 1 ? `, ${c.name}` : ""})` })))),
    costCenter: plain(lists[2]), category: plain(lists[0]), department: plain([...lists[1], ...users.map(u => u.department!)]), requester: team.people.filter(p => p.here).map(p => ({ value: p.id, label: p.name })),
    currency: plain([currency, ...charts.map(c => c.currency), ...used, "USD", "EUR", "GBP", "INR"]), supplierChoice: FIXED.supplierChoice!, supplierRisk: FIXED.supplierRisk!, kind: FIXED.kind!, priority: FIXED.priority!,
  };
  const wanted = RULE_KINDS.find(k => k.toLowerCase() === kind) ?? "APPROVAL";
  return <Rules key={wanted} kind={wanted} base="/settings?tab=rules" usual={defaultRouteWords(currency)} {...team} choices={choices}
    rules={rules.map(r => {
      const conditions = readConditions(r.conditions);
      return { id: r.id, kind: (RULE_KINDS as readonly string[]).includes(r.kind) ? (r.kind as RuleKind) : "APPROVAL", name: r.name, active: r.active, applies: RULE_MODULES.includes(r.module), broken: conditions === null, minAmount: r.minAmount === null ? null : Number(r.minAmount), maxAmount: r.maxAmount === null ? null : Number(r.maxAmount),
        // Category and department used to have places of their own. They're shown, and saved again, as conditions.
        conditions: [...(r.category ? [{ field: "category" as const, not: false, values: [r.category] }] : []), ...(r.department ? [{ field: "department" as const, not: false, values: [r.department] }] : []), ...(conditions ?? [])],
        message: r.message, watcherUserIds: r.watcherUserIds, watcherGroupIds: r.watcherGroupIds,
        steps: r.steps.map((s, i) => ({ beside: i > 0 && s.sequence === r.steps[i - 1].sequence, stepType: s.stepType as StepKey, stepLabel: s.stepLabel, approverUserIds: s.approverUserIds.length ? s.approverUserIds : s.assignedUserId ? [s.assignedUserId] : [], approverGroupIds: s.approverGroupIds, approverMode: s.approverMode === "ALL" ? "ALL" as const : "ANY" as const })) };
    })} />;
}

async function QuestionsTab({ org }: { org: Workspace }) {
  const [fields, categories] = await Promise.all([prisma.customField.findMany({ where: { organizationId: org.id, entity: { in: ["REQUISITION", "SUPPLIER"] } }, orderBy: { sortOrder: "asc" } }), labels(org.id, "CATEGORY")]);
  return <Questions categories={categories} questions={fields.map(f => ({ id: f.id, entity: f.entity as Question["entity"], name: f.name, fieldType: f.fieldType, required: f.required, active: f.active, options: f.options, categories: f.categories, helpText: f.helpText, conditional: !!f.conditions && Object.keys(f.conditions).length > 0 }))} />;
}

async function ListsTab({ org, list }: { org: Workspace; list?: string }) {
  const counts = await prisma.lookup.groupBy({ by: ["type"], where: { organizationId: org.id }, _count: true }), found = new Map(counts.map(c => [c.type, c._count]));
  const wanted = list && /^[A-Z0-9_]{2,40}$/.test(list) ? list : "CATEGORY";
  const types = [...new Set([...Object.keys(LISTS), ...[...found.keys()].sort(), wanted])];
  const entries = await prisma.lookup.findMany({ where: { organizationId: org.id, type: wanted }, orderBy: [{ sortOrder: "asc" }, { label: "asc" }], select: { id: true, code: true, label: true, parentCode: true, reviewers: true } });
  // Somebody can only be asked to review what a request is booked with.
  const reviewable = ["CATEGORY", "DEPARTMENT", "COST_CENTER"].includes(wanted) || !!await prisma.coaSegment.findFirst({ where: { linkedLookupType: wanted, chartOfAccount: { organizationId: org.id } }, select: { id: true } });
  return <Lists key={wanted} types={types.map(type => ({ type, count: found.get(type) ?? 0 }))} list={wanted} reviewable={reviewable} team={await teamOf(org.id)} entries={entries.map(e => ({ ...e, reviewers: readReviewers(e.reviewers) }))} />;
}

/** How many codes of one part the page lists. More can be found on the lists page, which has a search of its own. */
const CODES = 500;
async function CodesTab({ org }: { org: Workspace }) {
  const active = { where: { isActive: true } };
  const [charts, types, currency, team] = await Promise.all([
    prisma.chartOfAccount.findMany({ where: { organizationId: org.id }, orderBy: { name: "asc" }, include: { segments: { orderBy: { position: "asc" }, include: { _count: { select: { values: active } }, values: { ...active, orderBy: { code: "asc" }, take: CODES, select: { id: true, code: true, description: true, reviewers: true } } } } } }),
    prisma.lookup.groupBy({ by: ["type"], where: { organizationId: org.id, active: true }, orderBy: { type: "asc" }, _count: true }), workspaceCurrency(org.id), teamOf(org.id),
  ]);
  const linked = [...new Set(charts.flatMap(c => c.segments.flatMap(s => s.linkedLookupType ?? [])))], listed = new Map(await Promise.all(linked.map(async type => [type, await prisma.lookup.findMany({ where: { organizationId: org.id, type, active: true }, orderBy: [{ sortOrder: "asc" }, { code: "asc" }], take: CODES, select: { id: true, code: true, label: true, reviewers: true } })] as const)));
  return <Codes currency={currency} team={team} lists={types.map(t => t.type)} charts={charts.map(c => ({ id: c.id, name: c.name, code: c.code, currency: c.currency, companyCode: c.companyCode, isActive: c.isActive, reviewers: readReviewers(c.reviewers), parts: c.segments.map(s => ({ id: s.id, name: s.name, isRequired: s.isRequired, linkedLookupType: s.linkedLookupType, count: s.linkedLookupType ? types.find(t => t.type === s.linkedLookupType)?._count ?? 0 : s._count.values, values: s.linkedLookupType ? listed.get(s.linkedLookupType)!.map(e => ({ ...e, reviewers: readReviewers(e.reviewers) })) : s.values.map(v => ({ id: v.id, code: v.code, label: v.description, reviewers: readReviewers(v.reviewers) })) })) }))} />;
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
