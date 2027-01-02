import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Building2, Check, FileSignature, Gavel, type LucideIcon, PackagePlus, ReceiptText, ShoppingBasket, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import { getCurrentUser } from "@/lib/supabase/server";
import { activeModules } from "@/lib/licensing";
import { age, ago, day as dayText, moneyShort as money } from "@/lib/format";
import { axis, daysText, monthsHeadline, needsLine, PERIODS, readPeriod, shareLine, type Fact, type Period, type Share } from "@/lib/dashboard-numbers";
import { getToday, type Handled, type NeedsYou, type Stage, type Today } from "@/lib/today";
import { MonthsChart } from "@/components/MonthsChart";
import { Welcome } from "@/components/home/Welcome";
import { getRates } from "@/lib/rates";
import { homeRequests, type HomeRequest, type Stretch } from "@/lib/home-requests";
import type { LicenseModuleKey } from "@/lib/license-catalog";
import { ALL, BUYERS, type Role } from "@/lib/nav";
import { trialDaysLeft, TRIAL_DAYS } from "@/lib/trial";

const SHOWN = 6;
const WEEK = 7 * 86_400_000;

export default async function HomePage({ searchParams }: { searchParams: Promise<{ months?: string | string[] }> }) {
  const [result, query] = await Promise.all([getCurrentUser(), searchParams]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result, period = readPeriod(query.months);
  const modules = activeModules(organization) as LicenseModuleKey[], buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN", buying = modules.includes("INTAKE_TO_PO");
  const [t, mine] = await Promise.all([
    getToday({ id: profile.id, role: profile.role, organizationId: organization.id }, modules, period),
    buying ? getRates().then(rates => homeRequests(organization.id, profile.id, buyer, { currency: organization.reportingCurrency, rates })) : { own: true, rows: [] },
  ]);
  const flow = <Flow stages={t.stages} currency={t.currency} own={!buyer} />;
  const starts = STARTS.filter(s => s.roles.includes(profile.role as Role) && (!s.module || modules.includes(s.module))).map(s => (!buyer && s.href === "/suppliers/new" ? { ...s, title: "Ask for a supplier", text: "Procurement checks them before you can order" } : s));
  const side = [...(t.facts.length ? [<StandsOut key="facts" facts={t.facts} />] : []), <div key="flow">{flow}</div>, ...(t.handled ? [<HandledList key="handled" {...t.handled} />] : [])];

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-6 md:px-8 md:py-8">
      <Welcome name={profile.name.trim().split(/\s+/)[0]} where={[profile.department, organization.name].filter(Boolean).join(", ")} ask={buying} needs={t.needs.length} needsLine={needsLine(t.needs.map(i => i.action))}
        examples={buyer ? ["10 laptops for the design team", "Which orders are late?"] : ["10 laptops for the design team", "Where are my requests?"]} />
      {t.setup && <Trial days={trialDaysLeft(organization)} ends={organization.licenseExpiresAt} company={organization.name} />}
      {starts.length > 0 && <Starts starts={starts} />}
      {/* A new workspace can already have something to approve, such as an uploaded supplier list. */}
      {t.setup && t.needs.length > 0 && <NeedsList needs={t.needs} />}
      {t.setup ? <Setup {...t.setup} admin={profile.role === "ADMIN"} /> : (
        <>
          <div className="grid items-start gap-6 lg:grid-cols-3">
            <div className="min-w-0 space-y-6 lg:col-span-2">
              {t.needs.length > 0 && <NeedsList needs={t.needs} />}
              {buying && <Requests {...mine} />}
            </div>
            <div className="min-w-0 space-y-6">{side}</div>
          </div>
          <Glance t={t} buyer={buyer} />
          <Spending t={t} period={period} buyer={buyer} />
          {t.budgets.length > 0 && <Budgets budgets={t.budgets} />}
        </>
      )}
    </div>
  );
}

// ─── Starting something new ──────────────────────────────────────────────────

type Start = { icon: LucideIcon; title: string; text: string; href: string; roles: Role[]; module?: LicenseModuleKey };
const STARTS: Start[] = [
  { icon: Sparkles, title: "Buy something", text: "Say what you need. We ask for the rest", href: "/intake", roles: ALL, module: "INTAKE_TO_PO" },
  { icon: ShoppingBasket, title: "Order from a catalog", text: "Agreed prices, no quotes needed", href: "/catalogs", roles: ALL, module: "INTAKE_TO_PO" },
  { icon: Building2, title: "Add a supplier", text: "They fill in their own details online", href: "/suppliers/new", roles: ALL },
  { icon: Gavel, title: "Ask for quotes", text: "Several suppliers, compared side by side", href: "/sourcing/new", roles: BUYERS, module: "SOURCING" },
  { icon: FileSignature, title: "Write a contract", text: "From your own clauses, signed online", href: "/contracts/new", roles: BUYERS, module: "CONTRACTS" },
  { icon: ReceiptText, title: "Record an invoice", text: "Checked against the order and delivery", href: "/invoices/new", roles: BUYERS, module: "INVOICING" },
  { icon: PackagePlus, title: "Order directly", text: "You already know who, what and how much", href: "/purchase-orders/new", roles: BUYERS, module: "INTAKE_TO_PO" },
];

function Starts({ starts }: { starts: Start[] }) {
  const shown = starts.slice(0, 6);
  return (
    <section aria-labelledby="start">
      <h2 id="start" className="text-lg font-semibold text-gray-900">Start something new</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map(({ icon: Icon, title, text, href }) => (
          <li key={href}>
            <Link href={href} className="group flex h-full items-center gap-4 rounded-xl border border-gray-200 bg-white px-4 py-3.5 transition-colors hover:border-brand/40 hover:bg-brand-soft">
              <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand transition-colors group-hover:bg-white"><Icon className="size-5" strokeWidth={1.75} /></span>
              <span className="min-w-0"><span className="block text-sm font-semibold text-gray-900">{title}</span><span className="block text-sm text-gray-600">{text}</span></span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Trial({ days, ends, company }: { days: number | null; ends: Date | null; company: string }) {
  if (days === null || !ends) return null;
  return (
    <section className="rounded-xl border border-brand-tint bg-brand-soft px-5 py-4">
      <h2 className="text-base font-semibold text-gray-900">{company}&apos;s workspace is ready</h2>
      <p className="mt-1 text-sm leading-relaxed text-gray-700">This is a {TRIAL_DAYS}-day free trial, and every part of Ocriwa is switched on. It ends on {dayText(ends)}. Nothing is charged, and your data stays yours.</p>
    </section>
  );
}

// ─── Requests and how far along they are ─────────────────────────────────────

function Requests({ own, rows }: { own: boolean; rows: HomeRequest[] }) {
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="flex items-baseline justify-between gap-4 px-5 pb-3 pt-5">
        <h2 className="text-base font-semibold text-gray-900">{own ? "My requests" : "Latest requests"}</h2>
        {rows.length > 0 && <Link href={`/requisitions${own ? "?from=me" : ""}`} className="text-sm font-medium text-brand underline-offset-2 hover:underline">See all</Link>}
      </div>
      {rows.length === 0 ? <p className="border-t border-gray-100 px-5 py-8 text-sm text-gray-600">You haven&apos;t asked for anything yet. Type what you need in the box above, and follow it here until it arrives.</p> : (
        <ul className="divide-y divide-gray-100 border-t border-gray-100">
          {rows.map(r => (
            <li key={r.id}>
              <Link href={`/requisitions/${r.id}`} className="block px-5 py-4 transition-colors hover:bg-brand-soft">
                <span className="flex justify-between gap-5">
                  <span className="min-w-0">
                    <span className="block truncate text-xs text-gray-500">{[r.number, r.category, own ? null : r.requester].filter(Boolean).join(" · ")}</span>
                    <span className="mt-0.5 block truncate text-sm font-semibold text-gray-900">{r.title}</span>
                  </span>
                  <span className="shrink-0 text-right"><span className="block text-sm font-medium text-gray-900">{r.amount > 0 ? money(r.amount, r.currency) : "No price yet"}</span><span className="block text-xs text-gray-500">{ago(r.at)}</span></span>
                </span>
                <Progress parts={r.stretches} />
                <span className="mt-2 block truncate text-sm text-gray-600"><span className={`font-medium ${r.state === "stopped" ? "text-red-700" : r.state === "done" ? "text-good" : "text-gray-900"}`}>{r.now}</span>{r.detail && `. ${r.detail}`}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const SHADE: Record<Stretch["state"], string> = { done: "bg-good", now: "bg-brand", next: "bg-gray-200", stopped: "bg-red-700" }, WORD: Record<Stretch["state"], string> = { done: "done", now: "under way", next: "still to come", stopped: "stopped" };
/** One bar for each part this request goes through, so a longer route looks longer. */
function Progress({ parts }: { parts: Stretch[] }) {
  if (!parts.length) return null;
  return (
    <span className="mt-3 flex gap-1.5">
      {parts.map(p => (
        <span key={p.key} className="min-w-0 flex-1">
          <span aria-hidden="true" className={`block h-1.5 rounded-full ${SHADE[p.state]}`} />
          <span className={`mt-1 block truncate text-[11px] max-sm:sr-only ${p.state === "now" ? "font-medium text-brand" : "text-gray-500"}`}>{p.label}<span className="sr-only">: {WORD[p.state]}. </span></span>
        </span>
      ))}
    </span>
  );
}

const Card = ({ title, note, children, className = "" }: { title: string; note?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`min-w-0 rounded-xl border border-gray-200 bg-white p-5 ${className}`}>
    <h2 className="text-base font-semibold text-gray-900">{title}</h2>
    {note && <p className="mt-0.5 text-sm text-gray-500">{note}</p>}
    {children}
  </section>
);

// ─── Four figures ────────────────────────────────────────────────────────────

function Glance({ t, buyer }: { t: Today; buyer: boolean }) {
  const f = t.figures, cur = t.currency;
  return (
    <section aria-label="At a glance" className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <dl className="grid grid-cols-2 lg:grid-cols-4">
        <Figure label={buyer ? "Waiting for approval" : "Your requests in approval"} value={money(f.waiting.value, cur)} href="/requisitions"
          note={f.waiting.count === 0 ? "No requests waiting" : `${f.waiting.count} request${f.waiting.count === 1 ? "" : "s"}${f.waiting.oldest ? `, oldest ${age(f.waiting.oldest)}` : ""}`} />
        <Figure label="Ordered this month" value={money(f.ordered.value, cur)} href={buyer ? "/purchase-orders" : "/requisitions"}
          note={f.ordered.change === null ? "No orders by this point last month" : f.ordered.change === 0 ? "Level with this point last month" : <><Trend up={f.ordered.change > 0} />{Math.abs(f.ordered.change)}% {f.ordered.change > 0 ? "above" : "below"} this point last month</>} />
        <Figure label="Typical time to approve" value={f.approval.days === null ? "–" : daysText(f.approval.days)}
          note={f.approval.days === null ? "No approvals in the last 90 days" : `${f.approval.count} approved in 90 days${f.approval.before === null ? "" : `, was ${daysText(f.approval.before).toLowerCase()}`}`} />
        {f.toPay
          ? <Figure label="Approved to pay" value={money(f.toPay.value, cur)} href="/invoices" note={f.toPay.count === 0 ? "No invoices to pay" : `${f.toPay.count} invoice${f.toPay.count === 1 ? "" : "s"}, ${f.toPay.overdue ? `${f.toPay.overdue} overdue` : "none overdue"}`} />
          : <Figure label="On its way" value={money(f.arriving.value, cur)} href={buyer ? "/purchase-orders" : "/requisitions"} note={f.arriving.count === 0 ? "No deliveries expected" : `${f.arriving.count} order${f.arriving.count === 1 ? "" : "s"}, ${f.arriving.late ? `${f.arriving.late} late` : "none late"}`} />}
      </dl>
      {t.note && <p className="border-t border-gray-200 px-5 py-2.5 text-xs text-gray-500 md:px-7">{t.note} Each record keeps its own currency.</p>}
    </section>
  );
}

const Trend = ({ up }: { up: boolean }) => { const Icon = up ? TrendingUp : TrendingDown; return <Icon aria-hidden="true" className="mr-1 inline size-3.5 align-[-2px]" />; };

function Figure({ label, value, note, href }: { label: string; value: string; note: ReactNode; href?: string }) {
  return (
    <div className="relative min-w-0 border-gray-200 px-5 py-4 transition-colors even:border-l nth-[n+3]:border-t has-[a:hover]:bg-brand-soft md:px-7 lg:border-t-0! lg:not-first:border-l">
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
    <section id="waiting" className="min-w-0 scroll-mt-32 overflow-hidden rounded-xl border border-gray-200 bg-white">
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
        <div className="flex flex-wrap items-center gap-4">
          {buyer && <Link href="/analytics" className="text-sm font-medium text-brand underline-offset-2 hover:underline">Open Analytics</Link>}
          <nav aria-label="Period" className="flex rounded-lg border border-gray-200 bg-white p-0.5 text-sm">
            {PERIODS.map(p => <Link key={p} href={`/home?months=${p}`} scroll={false} aria-current={p === period ? "true" : undefined} className={`rounded-md px-3 py-1.5 ${p === period ? "bg-brand-tint font-medium text-brand" : "text-gray-600 hover:text-brand"}`}>{p} months</Link>)}
          </nav>
        </div>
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
      <Link href="/budgets" className="mt-4 inline-block text-sm font-medium text-brand underline-offset-2 hover:underline">{budgets.length > 6 ? `See all ${budgets.length} budgets` : "Open budgets"}</Link>
    </Card>
  );
}

function HandledList({ items, count }: { items: Handled[]; count: number }) {
  return (
    <Card title="Handled without you" note={count === 0 ? "Nothing in the last 7 days" : `${count} in the last 7 days`}>
      {count === 0 ? (
        <p className="mt-3 text-sm text-gray-600">Add a <Link href="/policies" className="font-medium text-brand underline underline-offset-2">policy rule</Link> to let small, trusted purchases go through on their own.</p>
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
    { done: suppliers > 0, title: "Add your suppliers", detail: suppliers ? `${suppliers} added` : "One at a time, or all together from a spreadsheet", href: "/suppliers" },
    ...(admin ? [
      { done: people > 1, title: "Invite your team", detail: people > 1 ? `${people} people have access` : "Approvers, buyers and anyone who requests purchases", href: "/settings?tab=people" },
      { done: rules > 0, title: "Set who approves what", detail: rules ? `${rules} approval rule${rules === 1 ? "" : "s"} in place` : "By amount, category or department", href: "/settings?tab=rules" },
    ] : []),
    { done: false, title: "Raise the first request", detail: "Spending figures and charts fill in from here", href: "/intake/form" },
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
