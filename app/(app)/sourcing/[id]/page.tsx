import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ActivityLog } from "@/components/ActivityLog";
import { AgentProposal, AskAgent } from "@/components/AgentHelp";
import { Facts, Heading, Panel, Progress } from "@/components/RecordPage";
import { AddBidder, AfterAward, BidderActions, CancelEvent, ChooseQuote, CloseNow, DueDate, EditBrief, SendForQuotes } from "@/components/SourcingActions";
import { RiskPill, SourcingStatusPill, SupplierStatusPill, TonePill } from "@/components/StatusPill";
import { When } from "@/components/When";
import { describeAction } from "@/lib/agents/describe";
import { getAgent } from "@/lib/agents/registry";
import { pendingActions } from "@/lib/agents/runtime";
import { currenciesFor } from "@/lib/direct-order-options";
import { ago, day, money } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { listValues } from "@/lib/list-values";
import { prisma } from "@/lib/prisma";
import { closeOverdueEvents, scoreBids, WEIGHTS } from "@/lib/sourcing";
import { beforeSending, canReopen, eventType, requestStage, sourcingHeadline, sourcingJourney } from "@/lib/sourcing-rules";
import { getCurrentUser } from "@/lib/supabase/server";
import { vendorReadiness } from "@/lib/vendors";

// Leaves time for the agent that closing a request may start.
export const maxDuration = 300;

type Question = { id: string; text: string; required: boolean };
type Evaluation = { summary: string; recommendedInviteId: string; notes: { inviteId: string; note: string }[] };
const quantity = (i: { quantity: unknown; unit: string | null }) => `${Number(i.quantity)}${i.unit ? ` ${i.unit}` : ""}`;

export default async function SourcingEventPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ setup?: string }> }) {
  const [{ id }, q, result] = await Promise.all([params, searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if ((profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") || !hasModule(organization, "SOURCING")) notFound();
  const agents = hasModule(organization, "AGENTS");
  await closeOverdueEvents(organization.id); // a due date that has passed counts now, not at tomorrow's check

  const e = await prisma.sourcingEvent.findFirst({
    where: { id, organizationId: organization.id },
    include: {
      owner: { select: { name: true } }, items: { orderBy: { sequence: "asc" } },
      // tokenHash is never selected: it's the credential behind a supplier's link.
      invites: { orderBy: { createdAt: "asc" }, select: { id: true, name: true, contactName: true, email: true, status: true, invitedAt: true, viewedAt: true, declineReason: true, supplierId: true, supplier: { select: { id: true, name: true, status: true, onboardingStage: true, riskLevel: true } }, bid: { include: { lines: true } } } },
    },
  });
  if (!e) notFound();
  const draft = e.status === "DRAFT", open = e.status === "OPEN", deciding = e.status === "EVALUATION", awarded = e.status === "AWARDED";
  const [request, contract, order, suppliers, lists, proposals] = await Promise.all([
    e.requisitionId ? prisma.requisition.findFirst({ where: { id: e.requisitionId, organizationId: organization.id }, select: { id: true, requisitionNumber: true, status: true, customFieldAnswers: true } }).then(r => r && { id: r.id, requisitionNumber: r.requisitionNumber, stage: requestStage(r) }) : null,
    e.awardedContractId ? prisma.contract.findFirst({ where: { id: e.awardedContractId, organizationId: organization.id }, select: { id: true, contractNumber: true } }) : null,
    e.awardedPoId ? prisma.purchaseOrder.findFirst({ where: { id: e.awardedPoId, organizationId: organization.id }, select: { id: true, poNumber: true } }) : null,
    draft || open ? prisma.supplier.findMany({ where: { organizationId: organization.id, status: { in: ["ACTIVE", "PENDING_APPROVAL"] }, id: { notIn: e.invites.flatMap(i => i.supplierId ?? []) } }, orderBy: { name: "asc" }, select: { id: true, name: true, contactEmail: true } }) : [],
    draft ? listValues(organization.id) : null,
    agents ? pendingActions(organization.id, getAgent, { input: { path: ["eventId"], equals: id } }) : [],
  ]);

  const view = { ...e, items: e.items.length, invites: e.invites.map(i => ({ ...i, quoted: !!i.bid })), request, contract, order, onboarding: e.invites.find(i => i.id === e.awardedInviteId)?.supplier?.status !== "ACTIVE" };
  const quoted = e.invites.filter(i => i.bid), scores = scoreBids(quoted.map(i => ({ inviteId: i.id, total: Number(i.bid!.totalAmount), leadTimeDays: i.bid!.leadTimeDays, riskLevel: i.supplier?.riskLevel ?? null })));
  const scoreOf = new Map(scores.map(s => [s.inviteId, s])), ranked = [...quoted].sort((a, b) => scoreOf.get(a.id)!.rank - scoreOf.get(b.id)!.rank);
  const winner = e.invites.find(i => i.id === e.awardedInviteId) ?? null, ready = winner ? vendorReadiness(winner.supplier) : null;
  const evaluation = e.evaluation as Evaluation | null, questions = (Array.isArray(e.questions) ? e.questions : []) as Question[];
  const checks = beforeSending({ items: e.items.length, invites: e.invites, deadline: e.deadline }), canSend = checks.every(c => c.done), nobody = canReopen(e, quoted.length);
  // Until the request behind it is approved, nothing can be ordered or signed.
  const stage = request?.stage ?? null, early = stage === "before" || stage === "approvers", behind = request && <Link href={`/requisitions/${request.id}`} className="font-medium text-brand underline-offset-2 hover:underline">{request.requisitionNumber}</Link>;
  const due = e.deadline?.toISOString() ?? null, awarding = proposals.some(a => a.tool === "award_bid");
  const best = (itemId: string) => Math.min(...quoted.flatMap(i => i.bid!.lines.filter(l => l.itemId === itemId).map(l => Number(l.unitPrice))));
  const waiting = e.invites.filter(i => !i.bid && i.status !== "DECLINED").length, settingUp = draft && agents && !proposals.length;
  const about = ([["Asking for", eventType(e.type)], ["Category", e.category], ["Needed by", e.requiredDate && day(e.requiredDate)], ["Deliver to", e.deliveryLocation], ["Currency", e.currency]] as [string, string | null | undefined][]).filter(([, v]) => v);
  const terms = (i: (typeof quoted)[number]) => [i.bid!.leadTimeDays != null ? `${i.bid!.leadTimeDays} day${i.bid!.leadTimeDays === 1 ? "" : "s"} to deliver` : "No delivery time given", i.bid!.paymentTerms].filter(Boolean).join(", ");

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <SourcingStatusPill status={e.status} />
          <h1 className="mt-2 break-words text-2xl font-semibold text-gray-900">{e.title}</h1>
          <p className="mt-1 text-sm text-gray-600">{sourcingHeadline(view)}</p>
        </div>
        <div className="text-sm text-gray-500 sm:text-right">
          {awarded && winner?.bid && <p className="text-2xl font-semibold text-gray-900">{money(Number(winner.bid.totalAmount), e.currency)}</p>}
          <p className={awarded ? "mt-1" : ""}>{e.eventNumber}</p>
          {due && !awarded && e.status !== "CANCELLED" && <p className="mt-0.5">{open || draft ? "Due" : "Was due"} <When at={due} /></p>}
        </div>
      </header>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-10">
          {proposals.map(a => <AgentProposal key={a.id} id={a.id} by={getAgent(a.agentKey)?.title ?? "assistant"} says={describeAction(a)} />)}

          {draft && (
            <Panel title={canSend ? "Ready to send" : "Before you send it"}>
              <Facts facts={checks.map(c => ({ text: c.text, warn: !c.done }))} />
              <div className="mt-4 flex flex-wrap items-start gap-2.5">
                {canSend && <SendForQuotes id={e.id} count={e.invites.length} />}
                {checks.some(c => c.key === "deadline" && !c.done) && <DueDate id={e.id} deadline={due} label="Set the due date" submit="Save" />}
                {settingUp && <AskAgent agent="rfq-assistant" input={{ eventId: e.id }} auto={q.setup === "1" && e.items.length === 0} label={e.items.length ? "Ask the assistant" : "Have the assistant set it up"} working="Listing the items and looking for suppliers." ask="Anything it should know? (optional)" />}
              </div>
              {canSend && <p className="mt-3 text-sm text-gray-600">Each supplier gets a private link by email. They never see who else you asked, or your target prices. After this only the due date can change.</p>}
            </Panel>
          )}
          {open && (
            <Panel title={waiting ? "Waiting for quotes" : "Everyone has replied"}>
              <p className="mt-1 text-sm text-gray-600">{due && <>Quotes are due by <When at={due} />. </>}{quoted.length || waiting ? "You can choose once that passes, or stop earlier." : "Nobody will be quoting, so add another supplier below or cancel."}</p>
              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2.5">
                <DueDate id={e.id} deadline={due} label="Give them more time" submit="Save the new date" note="Everyone you asked is told by email." />
                {quoted.length > 0 && <CloseNow id={e.id} waiting={waiting} />}
              </div>
            </Panel>
          )}
          {nobody && (
            <Panel title="Nobody quoted in time">
              <p className="mt-1 text-sm text-gray-600">Set a later date to open it again. The suppliers you asked are told by email, and you can add others once it&apos;s open.</p>
              <div className="mt-4"><DueDate id={e.id} deadline={null} label="Open it again" submit="Open it again" /></div>
            </Panel>
          )}
          {deciding && quoted.length > 0 && !awarding && (
            <Panel title="Choose a supplier">
              {evaluation ? <p className="mt-2 max-w-[68ch] whitespace-pre-line text-sm text-gray-700">{evaluation.summary}</p> : agents && <div className="mt-3"><AskAgent agent="bid-evaluator" input={{ eventId: e.id }} label="Have the assistant compare them" working="Comparing the quotes." /></div>}
              <ChooseQuote id={e.id} currency={e.currency} then={stage === "before" ? `${request!.requisitionNumber} goes to its approvers with this supplier and price. If they're new, they're approved as a supplier first. The others hear once it's ordered.` : `${request && !order ? "The order is raised straight away. " : ""}The others are thanked by email and told you chose someone else.`} suggested={evaluation?.recommendedInviteId ?? null} quotes={ranked.map(i => ({ id: i.id, name: i.name, total: Number(i.bid!.totalAmount), note: terms(i) }))} />
            </Panel>
          )}
          {awarded && (
            <Panel title={order || contract ? `${winner?.name ?? "A supplier"} was chosen` : "What happens next"}>
              {e.awardReason && <p className="mt-2 max-w-[68ch] whitespace-pre-line break-words text-sm text-gray-700">{e.awardReason}</p>}
              {(order || contract) && <p className="mt-2 text-sm text-gray-600">{order && <Link href={`/purchase-orders/${order.id}`} className="font-medium text-brand underline-offset-2 hover:underline">Open {order.poNumber}</Link>}{order && contract && ", "}{contract && <Link href={`/contracts/${contract.id}`} className="font-medium text-brand underline-offset-2 hover:underline">Open {contract.contractNumber}</Link>}</p>}
              {!order && stage === "approvers" && <p className="mt-2 text-sm text-gray-600">{behind} is with its approvers, with this supplier and price. The order is raised by itself once it&apos;s approved.</p>}
              {!order && stage === "over" && <p className="mt-2 text-sm text-gray-600">{behind} isn&apos;t going ahead, so there&apos;s nothing to order.</p>}
              {!order && stage !== "over" && ready?.ready === false && <p className="mt-2 text-sm text-gray-600">{winner?.supplier?.status === "PENDING_APPROVAL" ? <>{winner.name} is still being onboarded, so nothing can be ordered or signed yet. {stage === "before" ? <>{behind} goes to its approvers by itself once they&apos;re approved.</> : request ? "The order is raised by itself once they're approved." : "You can draft the contract in the meantime."} </> : `${ready.reason} `}{winner?.supplier && <Link href={`/suppliers/${winner.supplier.id}`} className="font-medium text-brand underline-offset-2 hover:underline">Open the supplier</Link>}</p>}
              <AfterAward id={e.id} contract={!early && stage !== "over" && !contract && hasModule(organization, "CONTRACTS")} order={!early && stage !== "over" && !order && ready?.ready === true && hasModule(organization, "INTAKE_TO_PO")} />
            </Panel>
          )}

          {quoted.length > 0 && (
            <section>
              <Heading>{quoted.length === 1 ? "The quote" : `${quoted.length} quotes compared`}</Heading>
              <div tabIndex={0} role="region" aria-label="Quotes" className="mt-3 overflow-x-auto rounded-xl border border-gray-200 bg-white">
                <table className="w-full text-sm">
                  <thead><tr className="border-b border-gray-200 align-bottom">
                    <th scope="col" className="min-w-44 px-4 py-3 text-left font-medium text-gray-500">Price each</th>
                    {ranked.map(i => <th key={i.id} scope="col" className="min-w-36 px-4 py-3 text-right font-semibold text-gray-900">{i.name}{i.id === e.awardedInviteId && <span className="mt-1 block"><TonePill label="Chosen" tone="good" /></span>}</th>)}
                  </tr></thead>
                  <tbody className="divide-y divide-gray-100">
                    {e.items.map(it => { const low = best(it.id); return (
                      <tr key={it.id}>
                        <th scope="row" className="px-4 py-3 text-left font-normal text-gray-900"><span className="block break-words">{it.description}</span><span className="text-gray-500">{quantity(it)}{it.targetPrice != null && `, target ${money(Number(it.targetPrice), e.currency)}`}</span></th>
                        {ranked.map(i => { const l = i.bid!.lines.find(x => x.itemId === it.id), p = l ? Number(l.unitPrice) : null; return <td key={i.id} className={`px-4 py-3 text-right ${p === low && quoted.length > 1 ? "font-semibold text-good" : "text-gray-900"}`}>{p === null ? "Not priced" : money(p, e.currency)}{p === low && quoted.length > 1 && <span className="block text-xs font-normal">Lowest</span>}</td>; })}
                      </tr>); })}
                    <tr className="bg-brand-soft"><th scope="row" className="px-4 py-3 text-left font-semibold text-gray-900">Total</th>{ranked.map(i => <td key={i.id} className="px-4 py-3 text-right font-semibold text-gray-900">{money(Number(i.bid!.totalAmount), e.currency)}</td>)}</tr>
                    {([["Delivery", i => i.bid!.leadTimeDays != null ? `${i.bid!.leadTimeDays} days` : "Not given"], ["Payment terms", i => i.bid!.paymentTerms ?? "Not given"], ["Price held for", i => i.bid!.validityDays ? `${i.bid!.validityDays} days` : "Not given"], ["Supplier", i => i.supplier ? <SupplierStatusPill status={i.supplier.status} /> : "New"], ["Risk", i => i.supplier?.riskLevel ? <RiskPill level={i.supplier.riskLevel} /> : "Not checked"], ["Overall score", i => `${Math.round(scoreOf.get(i.id)!.score)} of 100`]] as [string, (i: (typeof ranked)[number]) => React.ReactNode][]).map(([label, cell]) => (
                      <tr key={label}><th scope="row" className="px-4 py-3 text-left font-normal text-gray-500">{label}</th>{ranked.map(i => <td key={i.id} className="px-4 py-3 text-right text-gray-900">{cell(i)}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-gray-500">The score is {WEIGHTS.price}% price, {WEIGHTS.leadTime}% delivery time and {WEIGHTS.risk}% supplier risk.</p>
              {ranked.some(i => i.bid!.notes || Object.keys((i.bid!.answers ?? {}) as object).length || evaluation?.notes.some(n => n.inviteId === i.id)) && (
                <ul className="mt-5 divide-y divide-gray-200 border-y border-gray-200">
                  {ranked.map(i => {
                    const answers = Object.entries((i.bid!.answers ?? {}) as Record<string, string>).filter(([, a]) => a), note = evaluation?.notes.find(n => n.inviteId === i.id)?.note;
                    if (!answers.length && !i.bid!.notes && !note) return null;
                    return (
                      <li key={i.id} className="py-4">
                        <p className="text-sm font-medium text-gray-900">{i.name}</p>
                        {i.bid!.notes && <p className="mt-1.5 max-w-[68ch] whitespace-pre-line break-words text-sm text-gray-700">“{i.bid!.notes}”</p>}
                        {answers.length > 0 && <dl className="mt-2 space-y-2">{answers.map(([k, a]) => <div key={k} className="text-sm"><dt className="text-gray-500">{questions.find(x => x.id === k)?.text ?? "Question"}</dt><dd className="max-w-[68ch] whitespace-pre-line break-words text-gray-900">{a}</dd></div>)}</dl>}
                        {note && <p className="mt-2 max-w-[68ch] text-sm text-gray-600">Assistant: {note}</p>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          <section>
            <Heading>Suppliers{e.invites.length > 0 && ` (${e.invites.length})`}</Heading>
            {e.invites.length === 0 ? <p className="mt-2 text-sm text-gray-600">Nobody yet. Three or more usually gets you a better price.</p> : (
              <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
                {e.invites.map(i => {
                  const said = i.status === "DECLINED" ? `Won't be quoting${i.declineReason ? `: “${i.declineReason}”` : ""}` : i.bid ? `Quoted ${ago(i.bid.submittedAt)}${i.bid.revision > 1 ? `, changed ${i.bid.revision - 1} time${i.bid.revision === 2 ? "" : "s"}` : ""}` : draft ? null : !i.invitedAt ? "The email didn't go out" : i.viewedAt ? `Opened it ${ago(i.viewedAt)}, no quote yet` : `Sent ${ago(i.invitedAt)}, not opened yet`;
                  return (
                    <li key={i.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-3.5">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-medium text-gray-900">{i.supplier ? <Link href={`/suppliers/${i.supplier.id}`} className="underline-offset-2 hover:text-brand hover:underline">{i.name}</Link> : i.name}</p>
                        <p className="mt-0.5 break-words text-sm text-gray-500">{[i.contactName, i.email].filter(Boolean).join(", ")}</p>
                        {said && <p className={`mt-0.5 break-words text-sm ${open && !i.invitedAt && !i.bid ? "text-red-700" : "text-gray-700"}`}>{said}</p>}
                      </div>
                      {(draft || (open && i.status !== "DECLINED")) && <BidderActions id={e.id} draft={draft} invite={{ id: i.id, name: i.name, email: i.email, fixed: !!i.bid, sent: !!i.invitedAt }} />}
                    </li>
                  );
                })}
              </ul>
            )}
            {(draft || open) && <div className="mt-4"><AddBidder id={e.id} open={open} suppliers={suppliers.map(s => ({ id: s.id, name: s.name, email: s.contactEmail }))} /></div>}
          </section>

          <section>
            <Heading>What you&apos;re asking for</Heading>
            {e.description && <p className="mt-3 max-w-[68ch] whitespace-pre-line break-words text-sm text-gray-900">{e.description}</p>}
            <dl className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">{about.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-gray-500">{k}</dt><dd className="mt-0.5 break-words text-sm text-gray-900">{v}</dd></div>)}</dl>
            {quoted.length === 0 && e.items.length > 0 && (
              <ul className="mt-5 divide-y divide-gray-200 border-y border-gray-200">
                {e.items.map(i => <li key={i.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3.5 text-sm"><div className="min-w-0"><p className="break-words font-medium text-gray-900">{i.description}</p>{i.specification && <p className="mt-0.5 max-w-[68ch] whitespace-pre-line break-words text-gray-500">{i.specification}</p>}</div><div className="text-right"><p className="text-gray-900">{quantity(i)}</p>{i.targetPrice != null && <p className="mt-0.5 text-gray-500">Target {money(Number(i.targetPrice), e.currency)}</p>}</div></li>)}
              </ul>
            )}
            {questions.length > 0 && <div className="mt-5"><h3 className="text-sm font-medium text-gray-900">Questions for suppliers</h3><ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-gray-700">{questions.map(x => <li key={x.id} className="break-words">{x.text}{x.required && <span className="text-gray-500"> (must be answered)</span>}</li>)}</ol></div>}
            {e.terms && <div className="mt-5"><h3 className="text-sm font-medium text-gray-900">Your terms</h3><p className="mt-1.5 max-w-[68ch] whitespace-pre-line break-words text-sm text-gray-700">{e.terms}</p></div>}
            {draft && lists && <div className="mt-5"><EditBrief id={e.id} label={e.items.length ? "Change this" : "Add items and details"} categories={lists.categories} currencies={currenciesFor(e.currency)} brief={{ title: e.title, type: e.type, category: e.category ?? "", currency: e.currency, description: e.description ?? "", deadline: due, requiredDate: e.requiredDate?.toISOString().slice(0, 10) ?? "", deliveryLocation: e.deliveryLocation ?? "", terms: e.terms ?? "", questions, items: e.items.map(i => ({ description: i.description, quantity: String(Number(i.quantity)), unit: i.unit ?? "", specification: i.specification ?? "", targetPrice: i.targetPrice == null ? "" : String(Number(i.targetPrice)) })) }} /></div>}
          </section>

          {(draft || open || deciding) && <CancelEvent id={e.id} sent={!draft} />}
        </div>

        <aside className={`space-y-10 lg:order-none ${draft || nobody || deciding || awarded ? "" : "order-first"}`}>
          <section><Heading>Progress</Heading><Progress items={sourcingJourney(view)} /></section>
          <div className="hidden lg:block"><ActivityLog entity="SOURCING" entityId={e.id} title="Activity" /></div>
        </aside>
      </div>
    </div>
  );
}
