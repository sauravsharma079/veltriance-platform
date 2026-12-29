import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Check } from "lucide-react";
import { getCurrentUser } from "@/lib/supabase/server";
import { activeModules } from "@/lib/licensing";
import { getToday, type Handled, type NeedsYou, type Spend, type Stage } from "@/lib/today";

const SHOWN = 8;

const money = (n: number, currency: string) => {
  try { return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-GB", { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(n); }
  catch { return `${currency} ${Math.round(n).toLocaleString()}`; }
};
function age(d: Date) {
  const h = Math.floor((new Date().getTime() - d.getTime()) / 3_600_000);
  if (h < 1) return "just now";
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"}`;
  const days = Math.floor(h / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}

export default async function TodayPage() {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const t = await getToday({ id: profile.id, role: profile.role, organizationId: organization.id }, activeModules(organization));
  const n = t.needs.length;

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold text-gray-900">{n === 0 ? "Nothing needs you right now" : n === 1 ? "1 thing needs you" : `${n} things need you`}</h1>
        <p className="mt-1 text-sm text-gray-500">{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
      </header>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <NeedsList needs={t.needs} />
        {t.handled ? <HandledList {...t.handled} /> : null}
      </div>

      <Flow stages={t.stages} currency={t.currency} />
      <SpendPanel spend={t.spend} currency={t.currency} />
      {t.otherCurrencies > 0 && <p className="mt-4 text-xs text-gray-500">Amounts are in {t.currency}. {t.otherCurrencies} record{t.otherCurrencies === 1 ? "" : "s"} in other currencies {t.otherCurrencies === 1 ? "is" : "are"} counted but not included in the totals.</p>}
    </div>
  );
}

function NeedsList({ needs }: { needs: NeedsYou[] }) {
  if (needs.length === 0) return (
    <section className="rounded-xl border border-gray-200 bg-white px-6 py-12 text-center">
      <Check className="mx-auto mb-3 size-6 text-moss" />
      <p className="text-sm text-gray-700">You&apos;re up to date. New decisions will appear here.</p>
    </section>
  );
  return (
    <section aria-label="Needs you" className="min-w-0 self-start overflow-hidden rounded-xl border border-gray-200 bg-white">
      <ul className="divide-y divide-gray-100">
        {needs.slice(0, SHOWN).map(i => (
          <li key={i.id}>
            <Link href={i.href} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 px-5 py-3.5 transition-colors hover:bg-brand-soft sm:grid-cols-[4.5rem_minmax(0,1fr)_auto]">
              <span className="col-span-2 text-sm font-semibold text-brand sm:col-span-1">{i.action}</span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-gray-900">{i.title}</span>
                <span className="block truncate text-xs text-gray-500">{i.detail}</span>
              </span>
              <span className="text-right">
                {i.amount !== undefined && <span className="block text-sm text-gray-900">{money(i.amount, i.currency!)}</span>}
                <span className="block text-xs text-gray-500">{age(i.since)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {needs.length > SHOWN && <p className="border-t border-gray-100 px-5 py-3 text-xs text-gray-500">Showing the {SHOWN} that have waited longest. {needs.length - SHOWN} more will move up as you clear these.</p>}
    </section>
  );
}

function HandledList({ items, count }: { items: Handled[]; count: number }) {
  return (
    <section>
      <h2 className="text-base font-semibold text-gray-900">Handled without you</h2>
      <p className="mt-0.5 text-sm text-gray-500">{count === 0 ? "Nothing in the last 7 days" : `${count} in the last 7 days`}</p>
      {count === 0 ? (
        <p className="mt-4 text-sm text-gray-600">Add a <Link href="/dashboard/policies" className="font-medium text-brand underline underline-offset-2">policy rule</Link> to let small, trusted purchases go through on their own.</p>
      ) : (
        <ul className="mt-4 space-y-4">
          {items.map(i => (
            <li key={i.id} className="flex gap-2.5 text-sm">
              <Check className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden="true" />
              <span className="min-w-0 break-words text-gray-700">{i.href ? <Link href={i.href} className="hover:text-brand hover:underline">{i.text}</Link> : i.text}<span className="block text-xs text-gray-500">{age(i.at)}{age(i.at) === "just now" ? "" : " ago"}</span></span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Flow({ stages, currency }: { stages: Stage[]; currency: string }) {
  return (
    <section className="mt-12">
      <h2 className="text-base font-semibold text-gray-900">Where purchases stand</h2>
      <ol className="mt-4 grid grid-cols-1 overflow-hidden rounded-xl bg-brand text-white sm:grid-flow-col sm:auto-cols-fr">
        {stages.map((s, i) => (
          <li key={s.key} className="relative border-t border-white/15 first:border-t-0 sm:border-l sm:border-t-0 sm:first:border-l-0">
            <Link href={s.href} className="block h-full px-5 py-5 transition-colors hover:bg-brand-hover">
              <span className="block text-sm text-white/80">{s.label}</span>
              <span className={`mt-2 block text-3xl font-semibold ${s.count ? "text-celadon" : "text-white/45"}`}>{s.count}</span>
              <span className="mt-1 block text-sm">{s.count ? money(s.value, currency) : "\u00a0"}</span>
              <span className="mt-0.5 block text-xs text-white/70">{s.oldest ? `Oldest: ${age(s.oldest)}` : "None"}</span>
            </Link>
            {i < stages.length - 1 && <ArrowRight aria-hidden="true" className="absolute -right-2.5 top-5 z-10 hidden size-5 rounded-full bg-brand p-0.5 text-white/70 sm:block" />}
          </li>
        ))}
      </ol>
    </section>
  );
}

function SpendPanel({ spend, currency }: { spend: Spend; currency: string }) {
  const topMonth = Math.max(...spend.months.map(m => m.value), 1), topCat = Math.max(...spend.quarter.map(c => c.value), 1);
  if (spend.months.every(m => m.value === 0)) return null;
  return (
    <section className="mt-12 grid gap-10 md:grid-cols-2">
      <div>
        <h2 className="text-base font-semibold text-gray-900">Orders placed this quarter</h2>
        <p className="mt-0.5 text-sm text-gray-500">{money(spend.quarterTotal, currency)} by category</p>
        <ul className="mt-4 space-y-3">
          {spend.quarter.map(c => (
            <li key={c.name} className="text-sm">
              <span className="flex justify-between gap-4"><span className="truncate text-gray-700">{c.name}</span><span className="text-gray-900">{money(c.value, currency)}</span></span>
              <span className="mt-1 block h-1.5 rounded-full bg-gray-200"><span className="block h-full rounded-full bg-chart-2" style={{ width: `${Math.max(2, (c.value / topCat) * 100)}%` }} /></span>
            </li>
          ))}
          {spend.quarter.length === 0 && <li className="text-sm text-gray-500">No orders yet this quarter.</li>}
        </ul>
      </div>
      <div>
        <h2 className="text-base font-semibold text-gray-900">Orders placed by month</h2>
        <p className="mt-0.5 text-sm text-gray-500">{spend.change === null ? "Last six months" : spend.change === 0 ? "This month is level with the same point last month" : `This month is ${Math.abs(spend.change)}% ${spend.change > 0 ? "above" : "below"} the same point last month`}</p>
        <ol className="mt-4 flex h-44 items-end gap-3">
          {spend.months.map((m, i) => (
            <li key={i} className="flex h-full min-w-0 flex-1 flex-col justify-end text-center">
              <span className="mb-1 truncate text-xs text-gray-600">{m.value ? money(m.value, currency) : ""}</span>
              <span className={`block rounded-t ${i === spend.months.length - 1 ? "bg-brand" : "bg-chart-5"}`} style={{ height: `${m.value ? Math.max(2, (m.value / topMonth) * 78) : 1}%` }} />
              <span className="mt-1.5 text-xs text-gray-500">{m.label}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
