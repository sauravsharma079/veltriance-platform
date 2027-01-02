import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SupplierFilters, type Filter } from "@/components/SupplierFilters";
import { RateSuppliers } from "@/components/RateSuppliers";
import { RISK_WORDS } from "@/lib/supplier-rules";
import { Bars, Card, KeyFigures, type KeyFigure } from "@/components/SupplierParts";
import { percent, Risks, Spend, SupplierTable, td, th } from "@/components/SupplierTable";
import { Tabs } from "@/components/Tabs";
import { periodStart, shares } from "@/lib/dashboard-numbers";
import { moneyShort, whole } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { convert, ratesNote, showIn } from "@/lib/rates";
import { changeWords } from "@/lib/supplier-profile";
import { getCurrentUser } from "@/lib/supabase/server";
import { addSums, needingAttention, openRisks, shareOf, spendBySupplier, supplierRows, supplierSight } from "@/lib/supplier-table";

const LIMIT = 100;
const FINISHED: Prisma.SupplierWhereInput = { OR: [{ portalSubmittedAt: { not: null } }, { onboardingStage: { in: ["COMPLIANCE_REVIEW", "PROCUREMENT_APPROVAL"] } }] };
type View = { key: string; label: string; where: Prisma.SupplierWhereInput; empty: string };

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<Partial<Record<"view" | "q" | "tab" | "category" | "centre" | "tag" | "owner" | "risk" | "rating" | "group" | "sort", string>>> }) {
  const [params, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN", onboarding = hasModule(organization, "SUPPLIER_RISK"), seesRisk = onboarding && profile.role !== "REQUESTOR";
  const pending = { status: "PENDING_APPROVAL" as const };
  const views: View[] = [
    { key: "all", label: "All", where: {}, empty: "No suppliers yet." },
    ...(onboarding ? [{ key: "review", label: "To review", where: { ...pending, ...FINISHED }, empty: "Nobody is waiting for a decision." }, { key: "onboarding", label: "Onboarding", where: { ...pending, NOT: FINISHED }, empty: "Nobody is onboarding right now." }]
      : [{ key: "review", label: "To approve", where: pending, empty: "Nobody is waiting for a decision." }]),
    { key: "approved", label: "Approved", where: { status: "ACTIVE" }, empty: "No approved suppliers yet." },
    ...(seesRisk ? [{ key: "risk", label: "High risk", where: { status: { in: ["ACTIVE" as const, "PENDING_APPROVAL" as const] }, riskLevel: { in: ["HIGH", "CRITICAL"] } }, empty: "No supplier is rated high risk." }] : []),
    { key: "stopped", label: "Not in use", where: { status: { in: ["BLOCKED", "INACTIVE"] } }, empty: "Nobody is blocked or retired." },
  ];
  const view = views.find(v => v.key === params.view) ?? views[0];
  const text = (k: keyof typeof params) => { const v = params[k]; return typeof v === "string" ? v.trim().slice(0, 120) : ""; };
  const q = text("q"), sight = supplierSight(organization, profile.role), org = { organizationId: organization.id };
  const [lists, sorts, people, looked, pressing, allSpend, { currency, rates }] = await Promise.all([
    buyer ? prisma.supplierUpload.findMany({ where: { ...org, status: "WAITING" }, orderBy: { createdAt: "asc" }, take: 5, select: { id: true, count: true, uploadedById: true, uploadedByName: true } }) : [],
    prisma.supplier.findMany({ where: org, select: { id: true, name: true, tier: true, category: true, costCenter: true, tags: true, groupName: true, assignedUserId: true, riskLevel: true, status: true, preferred: true, createdAt: true, portalSubmittedAt: true } }),
    prisma.user.findMany({ where: { ...org, assignedSuppliers: { some: {} } }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.supplier.count({ where: { ...org, assignedUserId: profile.id } }),
    needingAttention(organization.id, sight, {}), sight.spend ? spendBySupplier(organization.id) : new Map(), showIn(organization.id),
  ]);
  const values = (pick: (s: (typeof sorts)[number]) => string | null | string[]) => [...new Set(sorts.flatMap(pick).filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const unrated = sorts.filter(s => !s.riskLevel && s.status !== "BLOCKED" && s.status !== "INACTIVE").length;
  const tiers = values(s => s.tier).slice(0, 6), groups = values(s => s.groupName);

  const places: { key: string; label: string; count?: number }[] = [{ key: "", label: "All suppliers" }, ...(sight.next ? [{ key: "attention", label: "Needs attention", count: pressing.length }] : []), ...(groups.length || buyer ? [{ key: "groups", label: "Groups" }] : []), ...(looked || buyer ? [{ key: "mine", label: "Mine" }] : []), ...tiers.map(x => ({ key: `tier:${x}`, label: x }))];
  const tab = places.find(p => p.key === params.tab)?.key ?? "", grouped = tab === "groups";
  const choices: (Filter & { where: Prisma.SupplierWhereInput })[] = [
    { key: "category", label: "Category", value: text("category"), options: values(s => s.category).map(v => ({ value: v, label: v })), where: { category: text("category") } },
    { key: "centre", label: "Cost centre", value: text("centre"), options: values(s => s.costCenter).map(v => ({ value: v, label: v })), where: { costCenter: text("centre") } },
    { key: "tag", label: "Tag", value: text("tag"), options: values(s => s.tags).map(v => ({ value: v, label: v })), where: { tags: { has: text("tag") } } },
    { key: "owner", label: "Owner", value: text("owner"), options: [...people.map(p => ({ value: p.id, label: p.name })), { value: "none", label: "Nobody" }], where: { assignedUserId: text("owner") === "none" ? null : text("owner") } },
    { key: "group", label: "Group", value: text("group"), options: [...groups.map(v => ({ value: v, label: v })), ...(groups.length ? [{ value: "none", label: "No group" }] : [])], where: { groupName: text("group") === "none" ? null : text("group") } },
    ...(sight.risks ? [{ key: "rating", label: "Risk rating", value: text("rating"), options: [...Object.entries(RISK_WORDS).map(([value, w]) => ({ value, label: w.label })), { value: "none", label: "Not rated yet" }], where: { riskLevel: text("rating") === "none" ? null : text("rating") } }, { key: "risk", label: "Problems", value: text("risk"), options: [{ value: "open", label: "With problems to fix" }, { value: "none", label: "With none to fix" }], where: { riskFindings: text("risk") === "open" ? { some: { status: { not: "CLOSED" } } } : { none: { status: { not: "CLOSED" } } } } }] : []),
  ];
  const filters = choices.filter(f => f.options.length > 0 || f.value), on = filters.filter(f => f.value);
  const base: Prisma.SupplierWhereInput = { ...org, AND: [
    ...(q ? [{ OR: (["name", "code", "category", "city", "groupName"] as const).map(f => ({ [f]: { contains: q, mode: "insensitive" as const } })) }] : []),
    ...(tab === "mine" ? [{ assignedUserId: profile.id }] : tab.startsWith("tier:") ? [{ tier: tab.slice(5) }] : []), ...on.map(f => f.where),
  ] };
  const counts = await Promise.all(views.map(v => prisma.supplier.count({ where: { AND: [base, v.where] } })));
  const where: Prisma.SupplierWhereInput = { AND: [base, view.where] }, total = counts[views.indexOf(view)], bySpend = sight.spend && params.sort === "spend" && !grouped;

  // Ordered by what's been spent, which no column holds.
  const top = bySpend ? await (async () => {
    const ids = await prisma.supplier.findMany({ where, select: { id: true, name: true } });
    const of = (id: string) => (allSpend as Awaited<ReturnType<typeof spendBySupplier>>).get(id)?.find(s => s.currency === currency)?.amount ?? 0;
    return ids.sort((a, b) => of(b.id) - of(a.id) || a.name.localeCompare(b.name)).slice(0, LIMIT).map(s => s.id);
  })() : null;
  const urgent = tab === "attention" ? await needingAttention(organization.id, sight, where) : null, worth = (r: { spend: { currency: string; amount: number }[] }) => r.spend.find(s => s.currency === currency)?.amount ?? 0;
  if (urgent && bySpend) urgent.sort((a, b) => worth(b) - worth(a));
  const found = grouped ? [] : urgent ? urgent.slice(0, LIMIT) : await supplierRows(organization.id, sight, top ? { where: { id: { in: top } } } : { where, orderBy: view.key === "review" ? [{ createdAt: "asc" }] : [{ name: "asc" }], take: LIMIT });
  const rows = top && !urgent ? [...found].sort((a, b) => top.indexOf(a.id) - top.indexOf(b.id)) : found;
  const families = grouped ? await (async () => {
    const all = await prisma.supplier.findMany({ where, select: { id: true, groupName: true } });
    const [spend, risks] = await Promise.all([sight.spend ? spendBySupplier(organization.id) : null, sight.risks ? openRisks(organization.id) : null]);
    const names = [...new Set(all.map(s => s.groupName))].sort((a, b) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)));
    return names.map(name => { const inside = all.filter(s => s.groupName === name); return { name, count: inside.length, spend: addSums(inside.flatMap(s => spend?.get(s.id) ?? [])), open: inside.reduce((n, s) => n + (risks?.get(s.id) ?? 0), 0) }; });
  })() : [];

  const chosen = Object.fromEntries([...on.map(f => [f.key, f.value]), ["q", q], ["view", view.key === "all" ? "" : view.key], ["tab", tab], ["sort", bySpend ? "spend" : ""]].filter(([, v]) => v)) as Record<string, string>;
  const href = (change: Record<string, string>) => { const p = new URLSearchParams(Object.entries({ ...chosen, ...change }).filter(([, v]) => v)).toString(); return `/suppliers${p ? `?${p}` : ""}`; };
  const narrowed = !!q || on.length > 0, share = sight.spend ? shareOf(allSpend, new Map(sorts.map(s => [s.id, s.name])), currency) : null, shown = urgent ? urgent.length : total;
  const nothing = narrowed ? <>Nothing matches{q && ` “${q}”`} here. <Link href="/suppliers" className="text-brand underline-offset-2 hover:underline">Show all suppliers</Link></> : tab === "attention" ? "Nothing needs doing with any supplier here." : tab === "mine" ? "You aren't looking after any suppliers here. Procurement chooses an owner on a supplier's page." : view.empty;

  // The overview is about everyone, so it's only shown before anything is narrowed down.
  const dashboard = tab === "" && !narrowed && view.key === "all" && sorts.length > 0 && sight.next ? await (async () => {
    const now = new Date(), from = periodStart(12, now), back = new Date(now); back.setFullYear(back.getFullYear() - 1);
    const placed = sight.spend ? await prisma.purchaseOrder.findMany({ where: { ...org, supplierId: { not: null }, status: { notIn: ["DRAFT", "CANCELLED"] }, createdAt: { gte: periodStart(24, now) } }, select: { createdAt: true, totalAmount: true, currency: true, supplierId: true, supplier: { select: { name: true, category: true } }, requisition: { select: { category: true } } } }) : [];
    const orders = placed.flatMap(o => { const amount = convert(Number(o.totalAmount), o.currency, currency, rates); return amount === null ? [] : [{ ...o, amount }]; }), year = orders.filter(o => o.createdAt >= from), sum = (x: { amount: number }[]) => x.reduce((n, o) => n + o.amount, 0), total = sum(year), change = changeWords(total, sum(orders.filter(o => o.createdAt <= back)));
    const approved = sorts.filter(s => s.status === "ACTIVE"), waiting = sorts.filter(s => s.status === "PENDING_APPROVAL"), ready = onboarding ? waiting.filter(s => s.portalSubmittedAt).length : waiting.length, fresh = sorts.filter(s => s.createdAt >= from && s.status === "ACTIVE").length, high = sorts.filter(s => (s.status === "ACTIVE" || s.status === "PENDING_APPROVAL") && (s.riskLevel === "HIGH" || s.riskLevel === "CRITICAL")).length, late = pressing.filter(r => r.next[0].tone === "bad").length;
    const figures: KeyFigure[] = [
      { label: "Approved suppliers", value: String(approved.length), note: fresh ? `${fresh} added in the last 12 months` : `${approved.filter(s => s.preferred).length} preferred`, href: "/suppliers?view=approved" },
      ...(sight.spend ? [{ label: "Ordered in 12 months", value: moneyShort(total, currency), note: change ? change.charAt(0).toUpperCase() + change.slice(1) : `${year.length} order${year.length === 1 ? "" : "s"}` }] : []),
      { label: onboarding ? "Onboarding" : "To approve", value: String(waiting.length), note: ready ? `${ready} ready for a decision` : waiting.length ? "Waiting for their details" : "Nobody right now", warn: ready > 0, href: `/suppliers?view=${ready || !onboarding ? "review" : "onboarding"}` },
      { label: "Needs attention", value: String(pressing.length), note: late ? `${late} overdue` : pressing.length ? "Nothing overdue" : "Nothing to do", warn: late > 0, href: "/suppliers?tab=attention" },
      ...(sight.risks ? [{ label: "High risk", value: String(high), note: unrated ? `${unrated} not rated yet` : "Everyone is rated", href: "/suppliers?view=risk" }] : []),
    ];
    const names = shares(year.map(o => ({ name: o.supplier!.name, amount: o.amount, href: `/suppliers/${o.supplierId}` })), 5), kinds = shares(year.map(o => ({ name: o.requisition?.category || o.supplier!.category || "No category", amount: o.amount })), 5), buyers = new Set(year.map(o => o.supplierId)).size;
    const rows = (x: typeof names) => x.map(s => ({ name: s.name, value: whole(s.value, currency), note: percent(s.value, total), pct: (s.value / Math.max(...x.map(y => y.value))) * 100, href: s.href }));
    const live = sorts.filter(s => s.status === "ACTIVE" || s.status === "PENDING_APPROVAL"), LEVELS = [["CRITICAL", "bg-red-800"], ["HIGH", "bg-red-600"], ["MEDIUM", "bg-amber-500"], ["LOW", "bg-good"], ["", "bg-gray-400"]] as const, levels = LEVELS.map(([key, colour]) => ({ key, colour, n: live.filter(s => (s.riskLevel ?? "") === key).length })), most = Math.max(...levels.map(l => l.n), 1);
    return (
      <div className="mt-6 space-y-5">
        <KeyFigures label="Suppliers at a glance" figures={figures} />
        {(total > 0 || sight.risks) && <div className={`grid items-start gap-5 md:grid-cols-2 ${total > 0 && sight.risks ? "xl:grid-cols-3" : ""}`}>
          {total > 0 && <Card title="Who gets the most" note={names[0].pct >= 40 && buyers > 1 ? `${Math.round(names[0].pct)}% goes to ${names[0].name}, so it's worth having someone else who could step in.` : `${buyers} supplier${buyers === 1 ? "" : "s"} in the last 12 months`}><Bars rows={rows(names)} /></Card>}
          {total > 0 && <Card title="What it's spent on" note="By category, in the last 12 months"><Bars rows={rows(kinds)} /></Card>}
          {sight.risks && <Card title="Risk ratings" note={`${live.length - levels[4].n} of ${live.length} supplier${live.length === 1 ? "" : "s"} rated`}><Bars rows={levels.map(l => ({ name: RISK_WORDS[l.key]?.label ?? "Not rated yet", value: String(l.n), pct: (l.n / most) * 100, colour: l.colour, href: `/suppliers?rating=${l.key || "none"}` }))} /></Card>}
        </div>}
      </div>
    );
  })() : null;

  return (
    <div className="max-w-[92rem] px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><h1 className="text-2xl font-semibold text-gray-900">Suppliers</h1><p className="mt-1 text-sm text-gray-600">Who you buy from, how much, and what needs doing.</p></div>
        <div className="flex flex-wrap gap-2.5">
          {buyer && <Link href="/suppliers/upload" className="inline-flex h-10 items-center rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 transition-colors hover:border-gray-400">Upload a list</Link>}
          <Link href="/suppliers/new" className="inline-flex h-10 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-hover">{buyer ? "Add a supplier" : "Ask for a supplier"}</Link>
        </div>
      </header>

      {lists.length > 0 && <ul className="mt-5 space-y-2">{lists.map(l => <li key={l.id}><Link href={`/suppliers/upload/${l.id}`} className="block rounded-xl border border-brand/25 bg-white px-5 py-3.5 text-sm hover:bg-brand-soft"><span className="font-medium text-gray-900">{l.uploadedById === profile.id ? `Your list of ${l.count} is waiting for a colleague` : `${l.uploadedByName} uploaded ${l.count} supplier${l.count === 1 ? "" : "s"} for you to approve`}</span></Link></li>)}</ul>}

      {dashboard}

      <div className="mt-6"><Tabs label="Kinds of supplier" tabs={places.map(p => ({ label: p.label, count: p.count, href: href({ tab: p.key }), on: p.key === tab }))} /></div>
      <div className="mt-4">
        <SupplierFilters path="/suppliers" keep={Object.fromEntries(Object.entries({ tab, sort: bySpend ? "spend" : "" }).filter(([, v]) => v))} search={q}
          status={{ key: "view", label: "Status", value: view.key === "all" ? "" : view.key, options: views.map((v, i) => ({ value: v.key === "all" ? "" : v.key, label: `${v.label} (${counts[i]})` })) }}
          filters={filters.map(({ key, label, value, options }) => ({ key, label, value, options }))} />
      </div>

      {buyer && sight.risks && unrated > 0 && !grouped && <RateSuppliers count={unrated} />}

      <div className="mt-4">
        {grouped ? (
          groups.length === 0 || families.length === 0 ? <p className="rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">{groups.length === 0 ? "No supplier is in a group yet. Companies that belong together can share a group, which is set under “Edit details” on each one's page." : nothing}</p> : (
            <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
              <table className="w-full border-collapse">
                <thead><tr className="border-b border-gray-200 bg-canvas"><th scope="col" className={th}>Group</th><th scope="col" className={`${th} !text-right`}>Suppliers</th>{sight.spend && <th scope="col" className={`${th} !text-right`}>Total ordered</th>}{sight.risks && <th scope="col" className={th}>Problems</th>}</tr></thead>
                <tbody className="divide-y divide-gray-100">{families.map(f => (
                  <tr key={f.name ?? ""} className="relative transition-colors hover:bg-brand-soft">
                    <td className={td}><Link href={href({ tab: "", group: f.name ?? "none" })} className={`outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand ${f.name ? "font-medium text-gray-900" : "text-gray-500"}`}>{f.name ?? "No group"}</Link></td>
                    <td className={`${td} text-right`}>{f.count}</td>{sight.spend && <td className={`${td} text-right`}><Spend sums={f.spend} /></td>}{sight.risks && <td className={td}><Risks open={f.open} /></td>}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )
        ) : rows.length === 0 ? <p className="rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">{nothing}</p>
          : <SupplierTable rows={rows} sight={sight} share={share} spendHead={<Link href={href({ sort: bySpend ? "" : "spend" })} title={bySpend ? (urgent ? "Sort by what's most pressing" : "Sort by name") : "Sort by total ordered"} className="underline-offset-2 hover:text-brand hover:underline">Total ordered{bySpend && " ↓"}</Link>} />}
      </div>
      {!grouped && shown > LIMIT && <p className="mt-3 text-xs text-gray-500">Showing {LIMIT} of {shown}. Search or filter to find another.</p>}
      {sight.spend && (grouped ? families.length > 0 : rows.length > 0) && <p className={`mt-3 text-xs text-gray-500 ${grouped ? "" : "max-md:hidden"}`}>Total ordered is everything so far, including tax, in {currency}. Orders not sent yet and cancelled ones don&apos;t count. {ratesNote(currency, rates)}</p>}
    </div>
  );
}
