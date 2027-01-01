import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { TrendingDown, TrendingUp } from "lucide-react";
import { Chart } from "@/components/analytics/Charts";
import { Filters } from "@/components/analytics/Filters";
import { change, say } from "@/lib/analytics/build";
import { getReport, readChoice } from "@/lib/analytics/load";
import type { Figure } from "@/lib/analytics/types";
import { day } from "@/lib/format";
import { activeModules } from "@/lib/licensing";
import { getCurrentUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Analytics" };

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [q, me] = await Promise.all([searchParams, getCurrentUser()]);
  if (!me) redirect("/login");
  const { profile, organization } = me, modules = activeModules(organization);
  if (!["PROCUREMENT", "ADMIN"].includes(profile.role)) redirect("/home");
  if (!modules.includes("INTAKE_TO_PO")) return <p className="p-8 text-sm text-gray-600">Analytics comes with Intake to Purchase Order, which isn&apos;t in your plan. Ask your Admin about adding it.</p>;
  const choice = readChoice(q), { report: r, options } = await getReport(organization, modules, choice), view = r.sections.find(s => s.key === q.view) ?? r.sections[0];
  const link = (set: Record<string, string | null>, base = "/analytics") => {
    const now = { view: view.key === "overview" ? null : view.key, months: choice.months === 6 ? null : String(choice.months), category: choice.category, department: choice.department, currency: choice.currency, ...set }, p = new URLSearchParams(Object.entries(now).filter((e): e is [string, string] => !!e[1]));
    return `${base}${p.size ? `?${p}` : ""}`;
  };
  const picks = { category: Object.fromEntries(options.categories.map(c => [c, link({ category: c })])), department: Object.fromEntries(options.departments.map(d => [d, link({ department: d })])) };
  const wide = (i: number, n: number, kind: string) => kind === "heat" || n === 1 || (n % 2 === 1 && i === n - 1);
  const blocks = [...view.blocks].sort((a, b) => Number(b.kind === "heat") - Number(a.kind === "heat")), half = blocks.filter(b => b.kind !== "heat").length, heats = blocks.length - half;
  return (
    <div className="mx-auto max-w-6xl px-4 py-6 md:px-8 md:py-8">
      <header>
        <h1 className="text-2xl font-semibold text-gray-900">Analytics</h1>
        <p className="mt-1 text-sm text-gray-600">{day(r.from)} to {day(r.to)}, in {r.currency}. Changes are against the {r.months} months before.</p>
      </header>
      <Filters months={choice.months} category={choice.category} department={choice.department} currency={r.currency} options={options} view={view.key}
        downloads={(["xlsx", "pptx", "pdf"] as const).map(f => ({ format: f, href: link({ view: null, format: f }, "/api/analytics/export") }))} />

      <nav aria-label="Parts of the report" className="-mx-4 mt-6 flex gap-6 overflow-x-auto border-b border-gray-200 px-4 md:mx-0 md:px-0 print:hidden">
        {r.sections.map(s => <Link key={s.key} href={link({ view: s.key === "overview" ? null : s.key })} scroll={false} aria-current={s === view ? "page" : undefined} className={`shrink-0 border-b-2 pb-2.5 pt-1 text-sm font-medium transition-colors ${s === view ? "border-brand text-brand" : "border-transparent text-gray-600 hover:text-gray-900"}`}>{s.label}</Link>)}
      </nav>

      {view.key === "overview" && r.points.length > 0 && (
        <section className="mt-6 rounded-xl border border-brand-tint bg-brand-soft px-5 py-4">
          <h2 className="text-base font-semibold text-gray-900">Worth knowing</h2>
          <ul className="mt-2 grid gap-x-10 gap-y-1.5 text-sm text-gray-700 md:grid-cols-2">{r.points.map(p => <li key={p} className="flex gap-2.5"><span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-brand" />{p}</li>)}</ul>
        </section>
      )}

      <dl className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-gray-200 bg-gray-200 lg:grid-cols-4">
        {view.figures.map(f => <Tile key={f.key} f={f} currency={r.currency} />)}
        {view.figures.length % 4 > 0 && Array.from({ length: 4 - (view.figures.length % 4) }, (_, i) => <div key={i} aria-hidden="true" className={`bg-white ${i === 0 && view.figures.length % 2 ? "" : "max-lg:hidden"}`} />)}
      </dl>

      {blocks.length === 0 ? <p className="mt-6 rounded-xl border border-gray-200 bg-white px-6 py-14 text-center text-sm text-gray-600">{view.empty}{r.filters.length > 0 && <> <Link href={link({ category: null, department: null })} className="font-medium text-brand underline underline-offset-2">Show everything</Link></>}</p> : (
        <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
          {blocks.map((b, i) => (
            <section key={b.key} className={`min-w-0 rounded-xl border border-gray-200 bg-white p-5 ${wide(i - heats, half, b.kind) ? "lg:col-span-2" : ""}`}>
              <h2 className="break-words text-base font-semibold text-gray-900">{b.title}</h2>
              <p className="mb-5 mt-0.5 text-sm text-gray-500">{b.what}</p>
              <Chart block={b} currency={r.currency} picks={picks} />
            </section>
          ))}
        </div>
      )}
      {r.otherCurrencies > 0 && <p className="mt-5 text-sm text-gray-500">{r.otherCurrencies === 1 ? "1 record is" : `${r.otherCurrencies} records are`} in another currency and left out of the sums.</p>}
    </div>
  );
}

function Tile({ f, currency }: { f: Figure; currency: string }) {
  const c = change(f), Icon = c?.up ? TrendingUp : TrendingDown;
  return (
    <div className="min-w-0 bg-white px-5 py-4">
      <dt className="text-sm text-gray-600">{f.label}</dt>
      <dd className="mt-1 break-words font-display text-2xl font-semibold tracking-tight text-gray-900" title={f.value === null ? undefined : say(f.value, f.unit, currency, true)}>{say(f.value, f.unit, currency)}</dd>
      <dd className="mt-1 text-xs text-gray-500">{c && <span className={`mr-1.5 inline-flex items-center gap-1 font-medium ${c.good === null ? "text-gray-700" : c.good ? "text-good" : "text-red-700"}`}><Icon aria-hidden="true" className="size-3.5" />{c.text}</span>}{f.note}</dd>
    </div>
  );
}
