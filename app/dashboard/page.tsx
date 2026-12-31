import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Check, TrendingDown, TrendingUp } from "lucide-react";
import { getCurrentUser } from "@/lib/supabase/server";
import { activeModules } from "@/lib/licensing";
import { age, ago, moneyShort as money } from "@/lib/format";
import { axis, daysText, monthsHeadline, needsLine, PERIODS, readPeriod, shareLine, type Fact, type Period, type Share } from "@/lib/dashboard-numbers";
import { getToday, type Handled, type NeedsYou, type Stage, type Today } from "@/lib/today";
import { MonthsChart } from "@/components/MonthsChart";

const SHOWN = 6;
const WEEK = 7 * 86_400_000;

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ months?: string | string[] }> }) {
  const [result, query] = await Promise.all([getCurrentUser(), searchParams]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result, period = readPeriod(query.months);
  const t = await getToday({ id: profile.id, role: profile.role, organizationId: organization.id }, activeModules(organization), period);
  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN";
  const flow = <Flow stages={t.stages} currency={t.currency} own={!buyer} />, side = t.needs.length > 0 || t.facts.length > 0 || !!t.handled;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 md:px-8 md:py-8">
      <Hero t={t} buyer={buyer} />
      {/* A new workspace can already have something to approve, such as an uploaded supplier list. */}
      {t.setup && t.needs.length > 0 && <NeedsList needs={t.needs} />}
      {t.setup ? <Setup {...t.setup} admin={profile.role === "ADMIN"} /> : (
        <>
          {/* With nothing to decide, the picture of where purchases stand takes the main column instead. */}
          <div className="grid items-start gap-6 lg:grid-cols-3">
            <div className={`min-w-0 space-y-6 ${side ? "lg:col-span-2" : "lg:col-span-3"}`}>
              {t.needs.length > 0 ? <NeedsList needs={t.needs} /> : flow}
              {t.needs.length > 0 && t.handled && <HandledList {...t.handled} />}
            </div>
            {side && (
              <div className="min-w-0 space-y-6">
                {t.facts.length > 0 && <StandsOut facts={t.facts} />}
                {t.needs.length > 0 ? flow : t.handled && <HandledList {...t.handled} />}
              </div>
            )}
          </div>
          <Spending t={t} period={period} buyer={buyer} />
          {t.budgets.length > 0 && <Budgets budgets={t.budgets} />}
        </>
      )}
    </div>
  );
}

const Card = ({ title, note, children, className = "" }: { title: string; note?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`min-w-0 rounded-xl border border-gray-200 bg-white p-5 ${className}`}>
    <h2 className="text-base font-semibold text-gray-900">{title}</h2>
    {note && <p className="mt-0.5 text-sm text-gray-500">{note}</p>}
    {children}
  </section>
);

// ─── The top panel: what's waiting for you, and four figures ─────────────────

function Hero({ t, buyer }: { t: Today; buyer: boolean }) {
  const n = t.needs.length, f = t.figures, cur = t.currency;
  return (
    <header className="overflow-hidden rounded-2xl border border-brand-tint bg-brand-soft">
      <div className="px-5 pb-6 pt-6 md:px-7">
        <p className="text-sm text-gray-600">{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
        <h1 className="mt-1 text-2xl font-semibold text-gray-900 md:text-3xl">{n === 0 ? "Nothing needs you right now" : n === 1 ? "1 thing needs you" : `${n} things need you`}</h1>
        {n > 0 && <p className="mt-1.5 text-sm text-gray-600">{needsLine(t.needs.map(i => i.action))}</p>}
      </div>
      <dl className="grid grid-cols-2 border-t border-brand-tint bg-white lg:grid-cols-4">
        <Figure label={buyer ? "Waiting for approval" : "Your requests in approval"} value={money(f.waiting.value, cur)} href="/dashboard/requisitions"
          note={f.waiting.count === 0 ? "No requests waiting" : `${f.waiting.count} request${f.waiting.count === 1 ? "" : "s"}${f.waiting.oldest ? `, oldest ${age(f.waiting.oldest)}` : ""}`} />
        <Figure label="Ordered this month" value={money(f.ordered.value, cur)} href={buyer ? "/dashboard/purchase-orders" : "/dashboard/requisitions"}
          note={f.ordered.change === null ? "No orders by this point last month" : f.ordered.change === 0 ? "Level with this point last month" : <><Trend up={f.ordered.change > 0} />{Math.abs(f.ordered.change)}% {f.ordered.change > 0 ? "above" : "below"} this point last month</>} />
        <Figure label="Typical time to approve" value={f.approval.days === null ? "–" : daysText(f.approval.days)}
          note={f.approval.days === null ? "No approvals in the last 90 days" : `${f.approval.count} approved in 90 days${f.approval.before === null ? "" : `, was ${daysText(f.approval.before).toLowerCase()}`}`} />
        {f.toPay
          ? <Figure label="Approved to pay" value={money(f.toPay.value, cur)} href="/dashboard/invoices" note={f.toPay.count === 0 ? "No invoices to pay" : `${f.toPay.count} invoice${f.toPay.count === 1 ? "" : "s"}, ${f.toPay.overdue ? `${f.toPay.overdue} overdue` : "none overdue"}`} />
          : <Figure label="On its way" value={money(f.arriving.value, cur)} href={buyer ? "/dashboard/purchase-orders" : "/dashboard/requisitions"} note={f.arriving.count === 0 ? "No deliveries expected" : `${f.arriving.count} order${f.arriving.count === 1 ? "" : "s"}, ${f.arriving.late ? `${f.arriving.late} late` : "none late"}`} />}
      </dl>
      {t.otherCurrencies > 0 && <p className="border-t border-brand-tint bg-white px-5 py-2.5 text-xs text-gray-500 md:px-7">Amounts are in {cur}. Records in other currencies are counted, but their value isn&apos;t added.</p>}
    </header>
  );
}

const Trend = ({ up }: { up: boolean }) => { const Icon = up ? TrendingUp : TrendingDown; return <Icon aria-hidden="true" className="mr-1 inline size-3.5 align-[-2px]" />; };

function Figure({ label, value, note, href }: { label: string; value: string; note: ReactNode; href?: string }) {
  return (
    <div className="relative border-brand-tint min-w-0 px-5 py-4 transition-colors even:border-l nth-[n+3]:border-t has-[a:hover]:bg-brand-soft md:px-7 lg:border-t-0! lg:not-first:border-l">
      <dt className="text-sm text-gray-600">{href ? <Link href={href} className="outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand">{label}</Link> : label}</dt>
      <dd className="mt-1 font-display text-2xl font-semibold tracking-tight text-gray-900 md:text-3xl">{value}</dd>
      <dd className="mt-1 text-xs text-gray-500">{note}</dd>
    </div>
  );
}

// ─── What to do, what stands out, where things are ───────────────────────────

function NeedsList({ needs }: { needs: NeedsYou[] }) {
  const now = new Date().getTime();
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-gray-200 bg-white">
      <h2 className="px-5 pb-3 pt-5 text-base font-semibold text-gray-900">Waiting on you</h2>
      <ul className="divide-y divide-gray-100 border-t border-gray-100">
        {needs.slice(0, SHOWN).map(i => (
          <li key={i.id}>
            <Link href={i.href} className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1 px-5 py-3.5 transition-colors hover:bg-brand-soft sm:grid-cols-[5.5rem_minmax(0,1fr)_auto]">
              <span className="col-span-2 w-fit rounded-md bg-brand-soft px-2.5 py-1 text-xs font-semibold text-brand group-hover:bg-white sm:col-span-1">{i.action}</span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-gray-900">{i.title}</span>
                <span className="block truncate text-xs text-gray-500">{i.detail}</span>
              </span>
              <span className="text-right">
                {i.amount !== undefined && <span className="block text-sm font-medium text-gray-900">{money(i.amount, i.currency!)}</span>}
                <span className={`block text-xs ${now - i.since.getTime() > WEEK ? "font-medium text-amber-800" : "text-gray-500"}`}>{age(i.since)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {needs.length > SHOWN && <p className="border-t border-gray-100 px-5 py-3 text-xs text-gray-500">These have waited longest. {needs.length - SHOWN} more will move up as you clear them.</p>}
    </section>
  );
}

function StandsOut({ facts }: { facts: Fact[] }) {
  return (
    <Card title="What stands out">
      <ul className="mt-3 space-y-3">
        {facts.map(f => <li key={f.text}><Link href={f.href} className="group flex gap-2.5 text-sm text-gray-700 hover:text-brand"><ArrowRight aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand" /><span className="min-w-0 break-words group-hover:underline">{f.text}</span></Link></li>)}
      </ul>
    </Card>
  );
}

function Flow({ stages, currency, own }: { stages: Stage[]; currency: string; own: boolean }) {
  const top = Math.max(...stages.map(s => s.value), 1);
  return (
    <Card title={own ? "Where your purchases stand" : "Where purchases stand"}>
      <ol className="mt-3 space-y-1">
        {stages.map(s => (
          <li key={s.key}>
            <Link href={s.href} className="-mx-2 block rounded-lg px-2 py-2 transition-colors hover:bg-brand-soft">
              <span className="flex justify-between gap-3 text-sm"><span className={s.count ? "text-gray-900" : "text-gray-500"}>{s.label}{s.count > 0 && <span className="text-gray-500"> · {s.count}</span>}</span><span className={s.count ? "font-medium text-gray-900" : "text-gray-500"}>{s.count ? money(s.value, currency) : "None"}</span></span>
              <Track pct={(s.value / top) * 100} />
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}

const Track = ({ pct, color = "bg-ordered" }: { pct: number; color?: string }) => <span aria-hidden="true" className="mt-1.5 block h-2 rounded-r bg-gray-100">{pct > 0 && <span className={`block h-full rounded-r ${color}`} style={{ width: `${Math.min(100, Math.max(1.5, pct))}%` }} />}</span>;

// ─── Where the money goes ────────────────────────────────────────────────────

function Spending({ t, period, buyer }: { t: Today; period: Period; buyer: boolean }) {
  const cur = t.currency, ticks = axis(Math.max(...t.months.flatMap(m => [m.asked, m.ordered])));
  const bars = t.months.map(m => ({ ...m, askedText: money(m.asked, cur), orderedText: money(m.ordered, cur) }));
  return (
    <section aria-label="Spending" className="space-y-6 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-gray-900">{buyer ? "Spending" : "Your spending"}</h2>
        <nav aria-label="Period" className="flex rounded-lg border border-gray-200 bg-white p-0.5 text-sm">
          {PERIODS.map(p => <Link key={p} href={`/dashboard?months=${p}`} scroll={false} aria-current={p === period ? "true" : undefined} className={`rounded-md px-3 py-1.5 ${p === period ? "bg-brand-tint font-medium text-brand" : "text-gray-600 hover:text-brand"}`}>{p} months</Link>)}
        </nav>
      </div>
      <Card title={monthsHeadline(t.months, cur)}><div className="mt-4">{ticks.length > 1 ? <MonthsChart months={bars} ticks={ticks.map(v => ({ value: v, text: money(v, cur) }))} /> : <p className="py-10 text-center text-sm text-gray-500">Requests and orders will appear here month by month.</p>}</div></Card>
      {t.orderedTotal > 0 && (
        <div className="grid items-start gap-6 md:grid-cols-2">
          <Shares title="What was ordered" rows={t.categories} total={t.orderedTotal} currency={cur} />
          <Shares title="Who it was ordered from" rows={t.suppliers} total={t.orderedTotal} currency={cur} />
        </div>
      )}
    </section>
  );
}

function Shares({ title, rows, total, currency }: { title: string; rows: Share[]; total: number; currency: string }) {
  return (
    <Card title={title} note={`${money(total, currency)} in all. ${shareLine(rows) ?? ""}`}>
      <ul className="mt-4 space-y-3.5">
        {rows.map(r => (
          <li key={r.href ?? r.name} className="text-sm">
            <span className="flex justify-between gap-4"><span className="truncate text-gray-700">{r.href ? <Link href={r.href} className="hover:text-brand hover:underline">{r.name}</Link> : r.name}</span><span className="shrink-0 font-medium text-gray-900">{money(r.value, currency)}</span></span>
            <Track pct={r.pct} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Budgets({ budgets }: { budgets: Today["budgets"] }) {
  const tight = budgets.filter(b => b.pct >= b.warnPct).length;
  return (
    <Card title="Budgets" note={tight === 0 ? "All within their limits" : `${tight} of ${budgets.length} at or near the limit`}>
      <ul className="mt-4 grid gap-x-10 gap-y-4 md:grid-cols-2">
        {budgets.slice(0, 6).map(b => (
          <li key={b.id} className="text-sm">
            <span className="flex justify-between gap-4"><span className="truncate text-gray-700">{b.name}</span><span className="shrink-0 font-medium text-gray-900">{b.pct > 100 ? `Over by ${money(b.committed - b.amount, b.currency)}` : `${Math.floor(b.pct)}% used`}</span></span>
            <Track pct={b.pct} color={b.pct > 100 ? "bg-red-700" : b.pct >= b.warnPct ? "bg-amber-600" : "bg-ordered"} />
            <span className="mt-1 block text-xs text-gray-500">{money(b.committed, b.currency)} of {money(b.amount, b.currency)}</span>
          </li>
        ))}
      </ul>
      <Link href="/dashboard/budgets" className="mt-4 inline-block text-sm font-medium text-brand underline-offset-2 hover:underline">{budgets.length > 6 ? `See all ${budgets.length} budgets` : "Open budgets"}</Link>
    </Card>
  );
}

function HandledList({ items, count }: { items: Handled[]; count: number }) {
  return (
    <Card title="Handled without you" note={count === 0 ? "Nothing in the last 7 days" : `${count} in the last 7 days`}>
      {count === 0 ? (
        <p className="mt-3 text-sm text-gray-600">Add a <Link href="/dashboard/policies" className="font-medium text-brand underline underline-offset-2">policy rule</Link> to let small, trusted purchases go through on their own.</p>
      ) : (
        <ul className="mt-4 space-y-3.5">
          {items.map(i => (
            <li key={i.id} className="flex gap-2.5 text-sm">
              <Check className="mt-0.5 size-4 shrink-0 text-good" aria-hidden="true" />
              <span className="min-w-0 break-words text-gray-700">{i.href ? <Link href={i.href} className="hover:text-brand hover:underline">{i.text}</Link> : i.text}<span className="block text-xs text-gray-500">{ago(i.at)}</span></span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ─── A workspace with no purchases yet ───────────────────────────────────────

function Setup({ suppliers, rules, people, admin }: { suppliers: number; rules: number; people: number; admin: boolean }) {
  const steps = [
    { done: suppliers > 0, title: "Add your suppliers", detail: suppliers ? `${suppliers} added` : "One at a time, or all together from a spreadsheet", href: "/dashboard/suppliers" },
    ...(admin ? [
      { done: people > 1, title: "Invite your team", detail: people > 1 ? `${people} people have access` : "Approvers, buyers and anyone who requests purchases", href: "/dashboard/admin?tab=people" },
      { done: rules > 0, title: "Set who approves what", detail: rules ? `${rules} approval rule${rules === 1 ? "" : "s"} in place` : "By amount, category or department", href: "/dashboard/admin?tab=rules" },
    ] : []),
    { done: false, title: "Raise the first request", detail: "Spending figures and charts fill in from here", href: "/dashboard/intake/form" },
  ];
  return (
    <Card title="Get your first purchase through">
      <ol className="mt-3 divide-y divide-gray-100">
        {steps.map((s, i) => (
          <li key={s.title}>
            <Link href={s.href} className="-mx-2 flex items-center gap-4 rounded-lg px-2 py-3.5 transition-colors hover:bg-brand-soft">
              <span aria-hidden="true" className={`flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${s.done ? "bg-good text-white" : "bg-brand-soft text-brand"}`}>{s.done ? <Check className="size-4" /> : i + 1}</span>
              <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-gray-900">{s.title}{s.done && <span className="sr-only"> (done)</span>}</span><span className="block text-sm text-gray-500">{s.detail}</span></span>
              <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-gray-400" />
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}
