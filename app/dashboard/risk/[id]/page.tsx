import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AnswerList } from "@/components/risk/AnswerList";
import { Cancel, Decide, Draft, EditProblem, ExposureForm, OurChecks, Sent } from "@/components/risk/Assessment";
import { Bar, Exposure, RiskPill, SEVERITY, TonePill, Trend, wordFor } from "@/components/risk/Parts";
import { documentsShown, SupplierDocuments } from "@/components/SupplierDocuments";
import { AskException, CloseFinding, DecideException, NewFinding, RiskFlags } from "@/components/SupplierRiskActions";
import { Tabs } from "@/components/Tabs";
import { ago, day, moneyShort } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { workspaceCurrency } from "@/lib/intake/assist";
import { getCurrentUser } from "@/lib/supabase/server";
import { computeSupplierRisk, coverage, DOMAIN_WEIGHTS, reviewOf, riskEvidence, type RiskBreakdown } from "@/lib/supplier-risk";
import { spendBySupplier } from "@/lib/supplier-table";
import { hasTprm } from "@/lib/tprm/access";
import { canDecide, OPEN, ownAnswers } from "@/lib/tprm/assess";
import { EXPOSURE_WORDS, exposureOf, type Level, type Profile } from "@/lib/tprm/exposure";
import { CHECKS, questionsFor } from "@/lib/tprm/questions";
import { gapsOf, suggestion, type Answers, type Checks } from "@/lib/tprm/score";
import { DECISION_WORDS, standing } from "@/lib/tprm/standing";

export const metadata: Metadata = { title: "Risk file" };
const TABS = ["summary", "assessment", "areas", "problems", "documents", "history"] as const;
const DOMAINS = Object.keys(DOMAIN_WEIGHTS), box = "rounded-xl border border-gray-200 bg-white px-5 py-4", h2 = "text-base font-semibold text-gray-900", go = "font-medium text-brand underline-offset-2 hover:underline";
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
/** How an area that nothing covers yet can be checked. */
const howTo = (area: string) => (area === "Reputational" ? "Look them up in the news and record what you find, under Assessment." : "Their answers to an assessment cover this.");

/** Everything about one supplier's risk: how much harm they could do, how well it's under control, and what's being done. */
export default async function RiskFile({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ id }, { tab: wanted }, result] = await Promise.all([params, searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile: me, organization } = result;
  if ((me.role !== "PROCUREMENT" && me.role !== "ADMIN") || !hasTprm(organization)) notFound();
  const s = await prisma.supplier.findFirst({ where: { id, organizationId: organization.id }, omit: { portalTokenHash: true }, include: { documents: { orderBy: { createdAt: "desc" } }, onboardingProfile: true, assignedUser: { select: { name: true } }, riskAssessments: { orderBy: { createdAt: "desc" }, take: 20, omit: { tokenHash: true } } } });
  if (!s) notFound();
  const [problems, exceptions, snapshots, people, currency] = await Promise.all([
    prisma.riskFinding.findMany({ where: { supplierId: s.id }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: 200, include: { owner: { select: { name: true } } } }),
    prisma.riskException.findMany({ where: { supplierId: s.id }, orderBy: { createdAt: "desc" }, take: 30, include: { requestedBy: { select: { name: true } }, approvedBy: { select: { name: true } } } }),
    prisma.riskSnapshot.findMany({ where: { supplierId: s.id }, orderBy: { at: "desc" }, take: 60 }),
    prisma.user.findMany({ where: { organizationId: organization.id }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    workspaceCurrency(organization.id),
  ]);
  const now = new Date(), tab = TABS.find(t => t === wanted) ?? "summary", at = `/dashboard/risk/${s.id}`;
  const open = s.riskAssessments.find(a => OPEN.includes(a.status)) ?? null, past = s.riskAssessments.filter(a => a.status === "DECIDED" || a.status === "CANCELLED"), last = past.find(a => a.status === "DECIDED") ?? null, stands = standing(open, last, now);
  const b = s.riskBreakdown as unknown as RiskBreakdown | null, live = problems.filter(p => p.status !== "CLOSED"), fixed = problems.filter(p => p.status === "CLOSED"), late = live.filter(p => p.dueDate && p.dueDate < now).length, docs = documentsShown(s.documents, now), toCheck = docs.filter(d => d.shown === "PENDING").length;
  const doing = open ?? last, profile = doing?.profile as Profile | undefined, total = b?.domains.reduce((n, d) => n + d.weight, 0) ?? 1, areas = [...(b?.domains ?? [])].sort((x, y) => y.score - x.score), asking = exceptions.filter(x => x.status === "PENDING");
  const tabs = [["summary", "Summary"], ["assessment", "Assessment"], ["areas", "Areas"], ["problems", "Problems", live.length], ["documents", "Documents", docs.length], ["history", "History"]] as [string, string, number?][];

  /** The one thing to do now. */
  const next: [string, string, string] | null = stands.key === "answered" ? ["Review their answers", `They came in ${open!.submittedAt ? ago(open!.submittedAt) : "just now"}. Look at what falls short, then decide.`, "assessment"]
    : late ? [`Chase ${late} late problem${late === 1 ? "" : "s"}`, `${late === 1 ? "It's" : "They're"} past the date agreed to fix ${late === 1 ? "it" : "them"}.`, "problems"]
    : stands.key === "late" ? ["Chase their answers", `${stands.text}.`, "assessment"]
    : stands.key === "review" ? ["Send their next review", "It's time to look at them again. Last time's answers are filled in.", "assessment"]
    : stands.key === "draft" ? ["Finish the assessment", "It's started, but nobody has been asked anything yet.", "assessment"]
    : stands.key === "none" ? ["Say what they do for you", "Six short questions. They set how much harm this supplier could do, and what to ask them.", "assessment"]
    : asking.some(x => x.requestedById !== me.id) ? ["Decide on a risk", `${asking[0].requestedBy.name} is asking for one to be accepted.`, "problems"] : toCheck ? [`Check ${toCheck} document${toCheck === 1 ? "" : "s"}`, "Nobody has looked at what they sent yet.", "documents"] : null;

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <p className="text-sm"><Link href="/dashboard/risk" className={go}>Third-party risk</Link></p>
      <header className="mt-2 flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div className="min-w-0"><h1 className="break-words text-2xl font-semibold text-gray-900">{s.name}</h1><p className="mt-1 text-sm text-gray-600">{[s.category, s.country, s.status === "PENDING_APPROVAL" ? "being onboarded" : s.status === "BLOCKED" ? "blocked" : s.status === "INACTIVE" ? "not in use" : null].filter(Boolean).join(", ")}</p></div>
        <Link href={`/dashboard/suppliers/${s.id}`} className={`text-sm ${go}`}>Open their supplier page</Link>
      </header>
      <dl className="mt-5 grid gap-px overflow-hidden rounded-xl border border-gray-200 bg-gray-200 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {([["How much harm they could do", <Exposure key="e" level={s.exposure} />], ["Risk rating", <span key="r" className="flex flex-wrap items-center gap-2"><RiskPill level={s.riskLevel} />{b && <span className="text-gray-600">{b.riskScore} of 100</span>}</span>], ["Assessment", <TonePill key="a" label={stands.text} tone={stands.tone} />], ["Next review", s.riskReviewDue ? <span key="n" className={s.riskReviewDue < now ? "text-red-700" : "text-gray-900"}>{day(s.riskReviewDue)}</span> : <span key="n" className="text-gray-500">{last?.decision === "DECLINED" ? "None, they weren't accepted" : "Set when you decide"}</span>]] as const).map(([k, v]) => <div key={k} className="bg-white px-5 py-3.5"><dt className="text-gray-500">{k}</dt><dd className="mt-1.5">{v}</dd></div>)}
      </dl>
      <div className="mt-6"><Tabs label="Parts of this risk file" tabs={tabs.map(([key, label, count]) => ({ label, count, href: key === "summary" ? at : `${at}?tab=${key}`, on: tab === key }))} /></div>

      <div className="mt-5">
        {tab === "summary" && (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 space-y-6">
              {next && <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand/25 bg-white px-5 py-4"><div className="min-w-0"><h2 className={h2}>{next[0]}</h2><p className="mt-0.5 text-sm text-gray-600">{next[1]}</p></div><Link href={`${at}?tab=${next[2]}`} className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-hover">{stands.key === "none" ? "Start" : "Open"}</Link></section>}
              <section className={box}>
                <h2 className={h2}>How well it&apos;s under control</h2>
                {!b ? <p className="mt-1 text-sm text-gray-600">Not rated yet. It can be worked out now under Areas, and it&apos;s also done with the daily check.</p> : <>
                  <p className="mt-1 text-sm text-gray-600">{b.knockOut ? "Critical, because of a confirmed sanctions match." : `${b.riskScore} of 100, where higher is riskier. ${coverage(b)}.`}{b.escalated && !b.knockOut && " Raised to critical because you depend on them and several areas score high."}</p>
                  <ul className="mt-4 space-y-3">{areas.slice(0, 5).map(d => <li key={d.domain} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 text-sm sm:grid-cols-[14rem_minmax(0,1fr)_5rem]"><span className="truncate text-gray-900">{d.domain}</span><span className="max-sm:order-3 max-sm:col-span-2"><Bar score={d.score} /></span><span className="text-right text-gray-600">{wordFor(d.score)}</span></li>)}</ul>
                  <p className="mt-4 text-sm"><Link href={`${at}?tab=areas`} className={go}>See every area and why</Link></p>
                </>}
              </section>
              <section className={box}><h2 className={h2}>How the rating has moved</h2><Trend now={now} points={[...snapshots].reverse().map(x => ({ at: x.at, score: x.score, level: x.level }))} /></section>
            </div>
            <div className="space-y-6">
              <section className={box}>
                <h2 className={h2}>What they do for you</h2>
                {profile ? <>{profile.does && <p className="mt-2 break-words text-sm text-gray-900">{profile.does}</p>}<ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-gray-600">{(x => (x.length ? x : ["Nothing that could hurt you much"]))(exposureOf(profile).because).map(x => <li key={x}>{x}</li>)}</ul></> : <p className="mt-1 text-sm text-gray-600">Nobody has said yet, so their exposure isn&apos;t known.</p>}
              </section>
              {last && <section className={box}><h2 className={h2}>Last decision</h2><p className="mt-2"><TonePill {...DECISION_WORDS[last.decision!]} /></p><p className="mt-2 text-sm text-gray-600">{last.decidedByName}, {last.decidedAt && day(last.decidedAt)}</p>{last.decisionNote && <p className="mt-1 break-words text-sm text-gray-900">{last.decisionNote}</p>}</section>}
              <section className={box}><h2 className={h2}>At a glance</h2><dl className="mt-2 space-y-2 text-sm">{([["Problems open", live.length ? `${live.length}${late ? `, ${late} late` : ""}` : "None"], ["Ordered from them", await spendOf(organization.id, s.id, currency)], ["Looked after by", s.assignedUser?.name ?? "Nobody yet"], ["Contact", s.contactEmail ?? "No email yet"]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="shrink-0 text-gray-500">{k}</dt><dd className="min-w-0 break-words text-right text-gray-900">{v}</dd></div>)}</dl></section>
            </div>
          </div>
        )}

        {tab === "assessment" && await assessment()}

        {tab === "areas" && <div className="space-y-6">
          {!b ? <p className={`${box} text-sm text-gray-600`}>Not rated yet.</p> : <section className={box}><h2 className={h2}>Checked</h2><p className="mt-0.5 text-sm text-gray-600">Each area is scored out of 100, where higher is riskier. Some count more than others.</p>
            <ul className="mt-3 divide-y divide-gray-100">{areas.map(d => <li key={d.domain} className="py-4"><div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1.5 text-sm sm:grid-cols-[15rem_minmax(0,1fr)_7rem]"><h3 className="font-medium text-gray-900">{d.domain}</h3><span className="max-sm:order-3 max-sm:col-span-2"><Bar score={d.score} /></span><span className="text-right text-gray-900">{wordFor(d.score)}, {d.score}</span></div><ul className="mt-2 space-y-0.5 text-sm text-gray-600">{d.rationale.map(r => <li key={r} className="break-words">{r}</li>)}</ul><p className="mt-1.5 text-xs text-gray-500">{Math.round((d.weight / total) * 100)}% of the rating</p></li>)}</ul></section>}
          <section className={box}><h2 className={h2}>Facts only you can record</h2><RiskFlags id={s.id} rated={!!s.riskLevel} critical={s.businessCritical} sanctions={s.sanctionsConfirmed} /></section>
          {!!b?.unscored.length && <section className={box}><h2 className={h2}>Not checked yet</h2><p className="mt-0.5 text-sm text-gray-600">These are left out of the rating, so it could still change once they&apos;re looked at.</p><ul className="mt-2 divide-y divide-gray-100">{b.unscored.map(u => <li key={u.domain} className="py-3 text-sm"><p className="font-medium text-gray-900">{u.domain}</p><p className="text-gray-600">{howTo(u.domain)}</p></li>)}</ul></section>}
          {!!b?.notRelevant?.length && <section className={box}><h2 className={h2}>Doesn&apos;t apply</h2><ul className="mt-2 divide-y divide-gray-100">{b.notRelevant.map(u => <li key={u.domain} className="py-3 text-sm"><p className="font-medium text-gray-900">{u.domain}</p><p className="text-gray-600">{u.reason}.</p></li>)}</ul></section>}
        </div>}

        {tab === "problems" && <div className="space-y-6">
          <section className={box}><h2 className={h2}>To fix</h2>{live.length === 0 ? <p className="mt-1 text-sm text-gray-600">Nothing is open.</p> : <ul className="mt-2 divide-y divide-gray-100">{live.map(p => { const over = p.dueDate && p.dueDate < now; return <li key={p.id} className="py-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2"><div className="min-w-0"><p className="break-words font-medium text-gray-900">{p.description}</p><p className="text-gray-600">{[p.domain === "General" ? null : p.domain, p.owner ? `${p.owner.name} follows it up` : "nobody follows it up yet", p.status === "MITIGATING" ? "being fixed" : null].filter(Boolean).join(", ").replace(/^./, c => c.toUpperCase())}</p><p className={over ? "text-red-700" : "text-gray-600"}>{p.dueDate ? `${over ? "Was due" : "Fix by"} ${day(p.dueDate)}` : "No date set"}</p>{p.plan && <p className="mt-1.5 break-words border-l-2 border-gray-200 pl-3 text-gray-700">{p.plan}</p>}</div><TonePill {...SEVERITY[p.severity]} /></div>
            <div className="mt-2 flex flex-wrap items-start gap-x-5 gap-y-2"><EditProblem key={p.updatedAt.getTime()} supplierId={s.id} people={people} problem={{ id: p.id, severity: p.severity, status: p.status, plan: p.plan, ownerId: p.ownerId, dueDate: p.dueDate?.toISOString().slice(0, 10) ?? "" }} /><CloseFinding id={s.id} findingId={p.id} /></div></li>; })}</ul>}
            <div className="mt-4"><NewFinding id={s.id} domains={DOMAINS} /></div></section>
          <section className={box}><h2 className={h2}>Accepted risks</h2><p className="mt-0.5 max-w-[70ch] text-sm text-gray-600">A risk you&apos;ve chosen to live with for a while. It stays on record and stops counting against the rating until it runs out.</p>{exceptions.length > 0 && <ul className="mt-2 divide-y divide-gray-100">{exceptions.map(x => { const over = x.status === "EXPIRED" || (x.status === "APPROVED" && x.expiresAt && x.expiresAt < now); return <li key={x.id} className="py-3.5 text-sm"><p className="break-words font-medium text-gray-900">{x.justification}</p><p className="text-gray-600">{x.domain ? `${x.domain}. ` : ""}{x.status === "PENDING" ? `${x.requestedBy.name} is asking for this.` : x.status === "REJECTED" ? `Not accepted${x.approvedBy ? ` by ${x.approvedBy.name}` : ""}.` : over ? "No longer accepted, because it ran out." : `Accepted by ${x.approvedBy?.name ?? "Procurement"}${x.expiresAt ? ` until ${day(x.expiresAt)}` : ""}.`}</p>{x.status === "PENDING" && (x.requestedById === me.id ? <p className="text-gray-500">You asked, so someone else has to decide.</p> : <DecideException id={s.id} exceptionId={x.id} />)}</li>; })}</ul>}<div className="mt-4"><AskException id={s.id} domains={DOMAINS} /></div></section>
          {fixed.length > 0 && <section className={box}><details><summary className={`cursor-pointer ${h2}`}>{fixed.length} fixed</summary><ul className="mt-2 divide-y divide-gray-100">{fixed.map(p => <li key={p.id} className="py-3 text-sm"><p className="break-words font-medium text-gray-900">{p.description}</p><p className="text-gray-600">Fixed{p.closedAt && ` ${day(p.closedAt)}`}{p.evidenceNote && `. ${p.evidenceNote}`}</p></li>)}</ul></details></section>}
        </div>}

        {tab === "documents" && <section className={box}><h2 className={h2}>Documents</h2><p className="mt-0.5 text-sm text-gray-600">What they sent when they were onboarded or assessed, and anything you&apos;ve added.</p><SupplierDocuments supplierId={s.id} country={s.country} docs={docs} manage work /></section>}

        {tab === "history" && <div className="space-y-6">
          <section className={box}><h2 className={h2}>Assessments</h2>{past.length === 0 ? <p className="mt-1 text-sm text-gray-600">None finished yet.</p> : <ul className="mt-2 divide-y divide-gray-100">{past.map(a => <li key={a.id} className="py-4 text-sm"><div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1.5"><div className="min-w-0"><p className="font-medium text-gray-900">{day(a.decidedAt ?? a.updatedAt)}</p><p className="text-gray-600">{a.status === "CANCELLED" ? "Ended without a decision" : `Decided by ${a.decidedByName}`}. {EXPOSURE_WORDS[a.exposure]} exposure{a.submittedAt && `, answered by ${a.answeredByName ?? "the supplier"}`}.</p>{a.decisionNote && <p className="mt-1 break-words text-gray-900">{a.decisionNote}</p>}</div><TonePill {...(a.decision ? DECISION_WORDS[a.decision] : { label: "Ended", tone: "quiet" as const })} /></div>{a.submittedAt && a.status === "DECIDED" && <details className="mt-2"><summary className={`cursor-pointer ${go}`}>See the answers and checks</summary><div className="mt-2 rounded-lg bg-gray-50 px-4">{CHECKS.filter(c => (a.checks as Checks)[c.id]).map(c => { const x = (a.checks as Checks)[c.id]; return <p key={c.id} className="pt-3 text-gray-700">{x.result === "CONCERN" ? c.concern : c.clear}, checked by {x.by}.{x.note && ` ${x.note}`}</p>; })}<AnswerList profile={a.profile as Profile} exposure={a.exposure as Level} answers={a.answers as Answers} /></div></details>}</li>)}</ul>}</section>
          <section className={box}><h2 className={h2}>Changes to the rating</h2>{snapshots.length === 0 ? <p className="mt-1 text-sm text-gray-600">None yet.</p> : <ul className="mt-2 divide-y divide-gray-100">{snapshots.map((x, i) => { const was = snapshots[i + 1]; return <li key={x.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3 text-sm"><span className="text-gray-900">{day(x.at)}</span><span className="text-gray-600">{x.score} of 100{was && `, ${x.score > was.score ? "up" : "down"} from ${was.score}`}, {x.checked} areas checked</span><RiskPill level={x.level} /></li>; })}</ul>}</section>
        </div>}
      </div>
    </div>
  );

  async function assessment() {
    if (!open) return <div className="space-y-6">
      {last && <section className={box}><h2 className={h2}>{stands.text}</h2><p className="mt-1 text-sm text-gray-600">{s.riskReviewDue ? `The next review opens by itself on ${day(s.riskReviewDue)}. You can also start one now if something has changed.` : "You can start again if something has changed."} <Link href={`${at}?tab=history`} className={go}>See the answers</Link></p></section>}
      <div><h2 className={h2}>{last ? "Assess them again" : "What they do for you"}</h2><p className="mb-4 mt-0.5 max-w-[70ch] text-sm text-gray-600">{last ? "Check that this is still right. Last time's answers are kept, so they only have to look for what's changed." : "This sets how much harm they could do, which questions to ask them, and how often to look again."}</p><ExposureForm supplierId={s!.id} start={(last?.profile ?? {}) as Partial<Profile>} label={last ? "Start a new assessment" : "Continue"} /></div>
    </div>;
    const p = open.profile as Profile, level = open.exposure as Level, asked = questionsFor(p, level), answers = open.answers as Answers, filled = asked.filter(q => answers[q.id]).length, decidable = canDecide(open);
    const checks = <OurChecks supplierId={s!.id} id={open.id} checks={open.checks as Checks} list={CHECKS.map(({ id, label, help, clear, concern }) => ({ id, label, help, clear, concern }))} />, end = <Cancel supplierId={s!.id} id={open.id} />;
    const review = reviewOf(open), gaps = open.status === "SUBMITTED" ? gapsOf(review) : [], point = open.status === "SUBMITTED" ? suggestion(review) : { decision: "ACCEPTED" as const, why: "They could hardly hurt you, so you can accept them without asking anything." };
    const decide = decidable && <Decide key={open.updatedAt.getTime()} supplierId={s!.id} id={open.id} gaps={gaps} suggested={point.decision} why={point.why} people={people} own={!!open.answeredById} canTell={!!(open.sentTo ?? s!.contactEmail)} back={open.status === "SUBMITTED"} blocked={ownAnswers(open, me.id) ? "You filled in these answers, and this supplier could do real harm. So someone else in Procurement, or an Admin, makes the decision." : null} />;
    if (open.status === "DRAFT") return <div className="space-y-6"><Draft supplierId={s!.id} id={open.id} profile={p} exposure={level} email={s!.contactEmail} answers={answers} asked={asked.map(({ id, area, text, help, good }) => ({ id, area, text, help, partly: good !== "NO" }))} lowDecide={decide ? <div><h2 className={h2}>Or decide without asking</h2><div className="mt-3">{decide}</div></div> : null} />{checks}{end}</div>;
    if (open.status === "SENT") return <div className="space-y-6"><section className="rounded-xl border border-brand/25 bg-white p-5"><h2 className={h2}>{stands.text}</h2><p className="mt-1 break-words text-sm text-gray-600">Sent to {open.sentTo} {open.sentAt && ago(open.sentAt)}. {filled} of {asked.length} answered so far.{open.reminders > 0 && ` Reminded ${open.reminders === 1 ? "once" : `${open.reminders} times`}, last ${ago(open.lastReminderAt!)}.`}</p>{open.note && <p className="mt-2 break-words border-l-2 border-gray-200 pl-3 text-sm text-gray-700">You asked them to look again: {open.note}</p>}<Sent supplierId={s!.id} id={open.id} to={s!.contactEmail} /></section>{checks}{end}</div>;
    const then = computeSupplierRisk(s!, s!.onboardingProfile, s!.documents, { ...(await riskEvidence(s!.id)), review });
    return (
      <div className="space-y-6">
        <section className={box}><h2 className={h2}>{gaps.length === 0 ? "Nothing falls short" : `${gaps.length} of ${asked.length} answers fall${gaps.length === 1 ? "s" : ""} short`}</h2><p className="mt-1 text-sm text-gray-600">Answered by {open.answeredByName ?? "the supplier"} {open.submittedAt && ago(open.submittedAt)}.</p><p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-gray-600">With these answers, their rating would be <RiskPill level={then.riskLevel} /> {then.riskScore} of 100, with {lower(coverage(then))}.{s!.riskLevel && b && ` It's ${b.riskScore} now.`}</p></section>
        {checks}
        {decide}
        <section className={`${box} pb-1`}><h2 className={h2}>Every answer</h2><AnswerList profile={p} exposure={level} answers={answers} /></section>
        {end}
      </div>
    );
  }
}

async function spendOf(organizationId: string, supplierId: string, currency: string) {
  const all = (await spendBySupplier(organizationId)).get(supplierId) ?? [], mine = all.find(x => x.currency === currency) ?? all[0];
  return mine ? moneyShort(mine.amount, mine.currency) : "Nothing yet";
}
