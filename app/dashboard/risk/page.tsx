import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Bar, Exposure, RiskMap, RiskPill, SEVERITY, TonePill, wordFor } from "@/components/risk/Parts";
import { DecideException } from "@/components/SupplierRiskActions";
import { td, th } from "@/components/SupplierTable";
import { Tabs } from "@/components/Tabs";
import { age, day } from "@/lib/format";
import { workspaceCurrency } from "@/lib/intake/assist";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";
import { RISK_WORDS } from "@/lib/supplier-rules";
import { hasTprm } from "@/lib/tprm/access";
import { EXPOSURE_WORDS } from "@/lib/tprm/exposure";
import { areaAverages, riskRegister, toDo } from "@/lib/tprm/overview";
import { standing } from "@/lib/tprm/standing";

export const metadata: Metadata = { title: "Third-party risk" };
const TABS = ["overview", "suppliers", "assessments", "problems", "accepted"] as const, LIMIT = 200;
const box = "h-9 rounded-lg border border-gray-300 bg-white px-2.5 text-sm text-gray-900 outline-none focus:border-brand focus:ring-1 focus:ring-brand";
const rowLink = "font-medium text-gray-900 outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand";
const Empty = ({ children }: { children: React.ReactNode }) => <p className="rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">{children}</p>;
const Table = ({ heads, children }: { heads: [string, string?][]; children: React.ReactNode }) => <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white"><table className="w-full border-collapse"><thead><tr className="border-b border-gray-200">{heads.map(([h, c]) => <th key={h} scope="col" className={`${th} ${c ?? ""}`}>{h}</th>)}</tr></thead><tbody className="divide-y divide-gray-100">{children}</tbody></table></div>;
const tr = "relative transition-colors hover:bg-brand-soft";

export default async function RiskPage({ searchParams }: { searchParams: Promise<Partial<Record<"tab" | "q" | "exposure" | "rating" | "show", string>>> }) {
  const [params, result] = await Promise.all([searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if ((profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") || !hasTprm(organization)) notFound();
  const tab = TABS.find(t => t === params.tab) ?? "overview", q = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "", closed = params.show === "fixed", org = { organizationId: organization.id }, now = new Date(), currency = await workspaceCurrency(organization.id);
  const [rows, problems, openProblems, accepted] = await Promise.all([
    riskRegister(organization.id, currency),
    tab === "problems" ? prisma.riskFinding.findMany({ where: { ...org, status: closed ? "CLOSED" : { not: "CLOSED" } }, orderBy: closed ? { closedAt: "desc" } : [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: LIMIT, include: { supplier: { select: { name: true } }, owner: { select: { name: true } } } }) : [],
    prisma.riskFinding.count({ where: { ...org, status: { not: "CLOSED" } } }),
    prisma.riskException.findMany({ where: { ...org, status: { in: ["PENDING", "APPROVED"] } }, orderBy: [{ status: "desc" }, { expiresAt: "asc" }], take: LIMIT, include: { supplier: { select: { name: true } }, requestedBy: { select: { name: true } }, approvedBy: { select: { name: true } } } }),
  ]);
  const set = (k: "exposure" | "rating", ok: Record<string, unknown>) => { const v = params[k]; return typeof v === "string" && (v === "none" || v in ok) ? v : ""; }, exposure = set("exposure", EXPOSURE_WORDS), rating = set("rating", RISK_WORDS);
  const shown = rows.filter(r => (!q || `${r.name} ${r.category ?? ""}`.toLowerCase().includes(q.toLowerCase())) && (!exposure || (r.exposure ?? "none") === exposure) && (!rating || (r.riskLevel ?? "none") === rating));
  const work = rows.filter(r => r.open).sort((a, b) => ["answered", "late", "review", "draft", "sent"].indexOf(a.stands.key) - ["answered", "late", "review", "draft", "sent"].indexOf(b.stands.key)), decided = rows.filter(r => r.last?.decidedAt).sort((a, b) => b.last!.decidedAt!.getTime() - a.last!.decidedAt!.getTime());
  const todo = toDo(rows, currency), asked = accepted.filter(x => x.status === "PENDING" && x.requestedById !== profile.id).length, done = rows.filter(r => r.last).length, mapped = rows.filter(r => r.exposure && r.riskLevel), averages = tab === "overview" ? areaAverages(rows) : [];
  const tabs = [["overview", "Overview"], ["suppliers", "Suppliers", rows.length], ["assessments", "Assessments", work.length], ["problems", "Problems", openProblems], ["accepted", "Accepted risks", accepted.length]] as [string, string, number?][];

  return (
    <div className="max-w-[92rem] px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">Third-party risk</h1>
      <p className="mt-1 max-w-[70ch] text-sm text-gray-600">{rows.length === 0 ? "How much harm each supplier could do, and how well it's under control." : `${done} of ${rows.length} supplier${rows.length === 1 ? "" : "s"} assessed. ${openProblems === 0 ? "No problems are open." : `${openProblems} problem${openProblems === 1 ? " is" : "s are"} open.`}`}</p>
      <div className="mt-6"><Tabs label="Parts of third-party risk" tabs={tabs.map(([key, label, count]) => ({ label, count, href: key === "overview" ? "/dashboard/risk" : `/dashboard/risk?tab=${key}`, on: tab === key }))} /></div>

      <div className="mt-5">
        {tab === "overview" && (rows.length === 0 ? <Empty>Add a supplier first, then assess them here.</Empty> : (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_26rem]">
            <div className="min-w-0 space-y-6">
              <section className="rounded-xl border border-gray-200 bg-white">
                <h2 className="px-5 pt-4 text-base font-semibold text-gray-900">What needs doing</h2>
                {asked > 0 && <Link href="/dashboard/risk?tab=accepted" className="mx-5 mt-3 block rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-900 hover:underline">{asked === 1 ? "Someone is" : `${asked} people are`} asking for a risk to be accepted</Link>}
                {todo.length === 0 ? <p className="px-5 pb-5 pt-2 text-sm text-gray-600">Nothing right now.</p> : <ul className="mt-2 divide-y divide-gray-100">{todo.slice(0, 15).map(t => <li key={t.key} className={`${tr} flex items-baseline gap-4 px-5 py-3 text-sm`}><span className="w-14 shrink-0 font-medium text-brand">{t.do}</span><span className="min-w-0"><Link href={t.href} className={rowLink}>{t.name}</Link><span className={`block ${t.bad ? "text-red-700" : "text-gray-600"}`}>{t.why}</span></span></li>)}</ul>}
                {todo.length > 15 && <p className="border-t border-gray-100 px-5 py-3 text-sm text-gray-600">And {todo.length - 15} more.</p>}
              </section>
              <section className="rounded-xl border border-gray-200 bg-white px-5 py-4">
                <h2 className="text-base font-semibold text-gray-900">Where the risk is</h2>
                <p className="mt-0.5 text-sm text-gray-600">The average for each area, over the suppliers it&apos;s been checked for. Longer is riskier.</p>
                <ul className="mt-4 space-y-3">{averages.map(a => <li key={a.area} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 text-sm sm:grid-cols-[15rem_minmax(0,1fr)_11rem]"><span className="truncate text-gray-900">{a.area}</span>{a.average === null ? <span className="text-gray-500 max-sm:text-right sm:col-span-2">Not checked for anyone yet</span> : <><span className="max-sm:order-3 max-sm:col-span-2"><Bar score={a.average} /></span><span className="text-right text-gray-600">{wordFor(a.average)}, {a.suppliers} checked</span></>}</li>)}</ul>
              </section>
            </div>
            <section className="rounded-xl border border-gray-200 bg-white px-5 py-4">
              <h2 className="text-base font-semibold text-gray-900">Exposure against control</h2>
              <p className="mb-4 mt-0.5 text-sm text-gray-600">Up is how much harm they could do. Across is how poorly it&apos;s controlled.</p>
              <RiskMap rows={mapped} href={(e, r) => `/dashboard/risk?tab=suppliers&exposure=${e}&rating=${r}`} />
              {mapped.length < rows.length && <p className="mt-4 border-t border-gray-100 pt-3 text-sm text-gray-600">{rows.length - mapped.length} {rows.length - mapped.length === 1 ? "isn't" : "aren't"} here yet. <Link href="/dashboard/risk?tab=suppliers&exposure=none" className="font-medium text-brand underline-offset-2 hover:underline">Set their exposure</Link></p>}
            </section>
          </div>
        ))}

        {tab === "suppliers" && <>
          <form className="flex flex-wrap items-center gap-2.5">
            <input type="hidden" name="tab" value="suppliers" />
            <label className="flex items-center gap-2 text-sm text-gray-600">Exposure<select name="exposure" defaultValue={exposure} className={box}><option value="">Any</option>{Object.entries(EXPOSURE_WORDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}<option value="none">Not set</option></select></label>
            <label className="flex items-center gap-2 text-sm text-gray-600">Rating<select name="rating" defaultValue={rating} className={box}><option value="">Any</option>{Object.entries(RISK_WORDS).map(([v, w]) => <option key={v} value={v}>{w.label}</option>)}<option value="none">Not rated yet</option></select></label>
            <input type="search" name="q" defaultValue={q} aria-label="Search suppliers" placeholder="Name or category" className={`${box} min-w-0 flex-1 px-3 sm:max-w-xs`} />
            <button className="h-9 rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:border-gray-400">Show</button>
            {(q || exposure || rating) && <Link href="/dashboard/risk?tab=suppliers" className="text-sm font-medium text-brand underline-offset-2 hover:underline">Clear</Link>}
          </form>
          <div className="mt-4">{shown.length === 0 ? <Empty>No supplier matches.</Empty> : <Table heads={[["Supplier"], ["Exposure"], ["Risk rating", "hidden sm:table-cell"], ["Assessment", "hidden md:table-cell"], ["Problems", "hidden lg:table-cell"], ["Next review", "hidden lg:table-cell"]]}>
            {shown.slice(0, LIMIT).map(r => <tr key={r.id} className={tr}>
              <td className={`${td} min-w-40`}><Link href={`/dashboard/risk/${r.id}`} className={rowLink}>{r.name}</Link><span className="block text-xs text-gray-500">{[r.category, r.status === "PENDING_APPROVAL" && "onboarding"].filter(Boolean).join(", ")}</span><span className="mt-1.5 block sm:hidden"><RiskPill level={r.riskLevel} /></span><span className="mt-1 block text-gray-600 md:hidden">{r.stands.text}</span></td>
              <td className={td}><Exposure level={r.exposure} /></td>
              <td className={`${td} hidden whitespace-nowrap sm:table-cell`}><RiskPill level={r.riskLevel} />{r.checked && <span className="mt-1 block text-xs text-gray-500">{r.checked}</span>}</td>
              <td className={`${td} hidden md:table-cell ${r.stands.tone === "bad" ? "text-red-700" : r.stands.tone === "waiting" ? "font-medium text-gray-900" : ""}`}>{r.stands.text}</td>
              <td className={`${td} hidden lg:table-cell`}>{r.problems ? <>{r.problems} open{r.late > 0 && <span className="text-red-700">, {r.late} late</span>}</> : <span className="text-gray-500">None</span>}</td>
              <td className={`${td} hidden whitespace-nowrap lg:table-cell`}>{r.riskReviewDue ? <span className={r.riskReviewDue < now ? "text-red-700" : ""}>{day(r.riskReviewDue)}</span> : <span className="text-gray-500">Not planned</span>}</td>
            </tr>)}
          </Table>}</div>
          {shown.length > LIMIT && <p className="mt-3 text-xs text-gray-500">Showing {LIMIT} of {shown.length}. Search to find another.</p>}
        </>}

        {tab === "assessments" && <div className="space-y-8">
          <section><h2 className="mb-3 text-base font-semibold text-gray-900">Under way</h2>{work.length === 0 ? <Empty>None right now. Open a supplier to start one.</Empty> : <Table heads={[["Supplier"], ["Where it stands"], ["Exposure", "hidden sm:table-cell"], ["How long", "hidden sm:table-cell"]]}>{work.map(r => <tr key={r.id} className={tr}><td className={td}><Link href={`/dashboard/risk/${r.id}?tab=assessment`} className={rowLink}>{r.name}</Link></td><td className={td}><TonePill label={r.stands.text} tone={r.stands.tone} /></td><td className={`${td} hidden sm:table-cell`}><Exposure level={r.exposure} /></td><td className={`${td} hidden sm:table-cell`}>{age(r.open!.submittedAt ?? r.open!.sentAt ?? r.open!.createdAt)}</td></tr>)}</Table>}</section>
          {decided.length > 0 && <section><h2 className="mb-3 text-base font-semibold text-gray-900">Decided</h2><Table heads={[["Supplier"], ["Decision"], ["Decided by", "hidden sm:table-cell"], ["Next review", "hidden sm:table-cell"]]}>{decided.slice(0, LIMIT).map(r => <tr key={r.id} className={tr}><td className={td}><Link href={`/dashboard/risk/${r.id}?tab=history`} className={rowLink}>{r.name}</Link></td><td className={td}>{standing(null, r.last).text}{r.open && ". A new one is under way"}</td><td className={`${td} hidden sm:table-cell`}>{r.last!.decidedByName}</td><td className={`${td} hidden sm:table-cell`}>{r.riskReviewDue ? day(r.riskReviewDue) : "Not planned"}</td></tr>)}</Table></section>}
        </div>}

        {tab === "problems" && <>
          <p className="mb-4 flex gap-4 text-sm">{([["", "Open"], ["fixed", "Fixed"]] as const).map(([v, l]) => <Link key={l} href={`/dashboard/risk?tab=problems${v && `&show=${v}`}`} aria-current={closed === !!v ? "page" : undefined} className={closed === !!v ? "font-medium text-gray-900 underline decoration-brand decoration-2 underline-offset-4" : "text-brand hover:underline"}>{l}</Link>)}</p>
          {problems.length === 0 ? <Empty>{closed ? "Nothing has been marked as fixed yet." : "No problems are open. Gaps found in an assessment show up here with who fixes them and by when."}</Empty> : <Table heads={[["Problem"], ["How serious"], ["Area", "hidden lg:table-cell"], ["Who's on it", "hidden md:table-cell"], [closed ? "Fixed" : "Fix by", "hidden sm:table-cell"]]}>{problems.map(f => { const late = !closed && f.dueDate && f.dueDate < now; return <tr key={f.id} className={tr}>
            <td className={`${td} min-w-48`}><Link href={`/dashboard/risk/${f.supplierId}?tab=problems`} className={rowLink}>{f.description}</Link><span className="block text-xs text-gray-500">{f.supplier.name}{f.status === "MITIGATING" && ", being fixed"}</span></td><td className={td}><TonePill {...SEVERITY[f.severity]} /></td><td className={`${td} hidden lg:table-cell`}>{f.domain}</td><td className={`${td} hidden md:table-cell`}>{f.owner?.name ?? <span className="text-gray-500">Nobody yet</span>}</td>
            <td className={`${td} hidden whitespace-nowrap sm:table-cell ${late ? "text-red-700" : ""}`}>{closed ? f.closedAt && day(f.closedAt) : f.dueDate ? `${day(f.dueDate)}${late ? ", late" : ""}` : <span className="text-gray-500">No date</span>}</td></tr>; })}</Table>}
        </>}

        {tab === "accepted" && (accepted.length === 0 ? <Empty>No risk has been accepted. Anyone can ask for one on a supplier&apos;s risk file, and someone else decides.</Empty> : <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">{accepted.map(x => <li key={x.id} className="px-5 py-4 text-sm"><p className="break-words font-medium text-gray-900">{x.justification}</p><p className="text-gray-600"><Link href={`/dashboard/risk/${x.supplierId}?tab=problems`} className="text-brand underline-offset-2 hover:underline">{x.supplier.name}</Link>{x.domain && `, ${x.domain}`}. {x.status === "PENDING" ? `${x.requestedBy.name} is asking for this.` : `Accepted by ${x.approvedBy?.name ?? "Procurement"}${x.expiresAt ? ` until ${day(x.expiresAt)}` : ""}.`}</p>{x.status === "PENDING" && (x.requestedById === profile.id ? <p className="mt-1 text-gray-500">You asked, so someone else has to decide.</p> : <DecideException id={x.supplierId} exceptionId={x.id} />)}</li>)}</ul>)}
      </div>
    </div>
  );
}
