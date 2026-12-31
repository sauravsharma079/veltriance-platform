import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ActivityLog } from "@/components/ActivityLog";
import { AgentProposal, AskAgent } from "@/components/AgentHelp";
import { AddSigner, AskToApprove, CancelContract, DecideContract, EditDetails, EditText, PrintButton, ShareDraft, SignerActions, TakeBack, TerminateContract, WithdrawContract, WriteComment } from "@/components/ContractActions";
import { Facts, Heading, Panel, Progress } from "@/components/RecordPage";
import { ContractStatusPill, TonePill } from "@/components/StatusPill";
import { TextChanges } from "@/components/TextChanges";
import { When } from "@/components/When";
import { describeAction } from "@/lib/agents/describe";
import { getAgent } from "@/lib/agents/registry";
import { pendingActions } from "@/lib/agents/runtime";
import { approvalVerdict, approverMayView, eligibleApprovers } from "@/lib/contract-approval";
import { approvalFacts, beforeApproval, beforeSharing, contractHeadline, contractJourney, contractType, ending, gapsIn, ourTurn } from "@/lib/contract-rules";
import { EDITABLE, expireContracts } from "@/lib/contracts";
import { currenciesFor } from "@/lib/direct-order-options";
import { ago, day, money } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";
import { vendorReadiness } from "@/lib/vendors";

const isoDay = (d: Date | null) => d?.toISOString().slice(0, 10) ?? "";

export default async function ContractPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ draft?: string; since?: string }> }) {
  const [{ id }, q, result] = await Promise.all([params, searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN";
  if ((!buyer && profile.role !== "APPROVER") || !hasModule(organization, "CONTRACTS")) notFound();
  await expireContracts(organization.id); // an end date that has passed counts now, not at tomorrow's check

  const c = await prisma.contract.findFirst({
    where: { id, organizationId: organization.id },
    include: {
      supplier: { select: { id: true, name: true, status: true, onboardingStage: true, riskLevel: true, contactName: true, contactEmail: true } }, owner: { select: { id: true, name: true } },
      // tokenHash is never selected: it's the credential behind a signing link.
      signatories: { orderBy: { createdAt: "asc" }, select: { id: true, party: true, name: true, email: true, title: true, status: true, signedName: true, signedAt: true, signedVersion: true, signedDocHash: true, declineReason: true, invitedAt: true } },
      comments: { orderBy: { createdAt: "asc" } },
      versions: { orderBy: { versionNumber: "desc" }, select: { versionNumber: true, changeNote: true, source: true, createdByName: true, createdAt: true } },
    },
  });
  if (!c || (!buyer && !approverMayView(c, profile.id))) notFound();

  const draft = c.status === "DRAFT", talking = c.status === "NEGOTIATION", approving = c.status === "PENDING_APPROVAL", signing = c.status === "PENDING_SIGNATURE", active = c.status === "ACTIVE";
  const editable = buyer && EDITABLE.includes(c.status), agents = buyer && hasModule(organization, "AGENTS"), theirs = ourTurn(c), owner = c.ownerId === profile.id;
  const since = Number(q.since) || (theirs ? c.currentVersion - 1 : 0), compare = since > 0 && since < c.currentVersion ? since : null;
  const [texts, eligible, verdict, approver, proposals, suppliers] = await Promise.all([
    prisma.contractVersion.findMany({ where: { contractId: id, versionNumber: { in: [c.currentVersion, ...(compare ? [compare] : [])] } }, select: { versionNumber: true, body: true } }),
    draft || talking || approving ? eligibleApprovers(organization.id, c.ownerId) : [],
    approving ? approvalVerdict({ organizationId: organization.id, ownerId: c.ownerId, approver: profile }) : null,
    c.approvedById || c.approverId ? prisma.user.findMany({ where: { organizationId: organization.id, id: { in: [c.approvedById, c.approverId].filter((x): x is string => !!x) } }, select: { id: true, name: true } }) : [],
    agents ? pendingActions(organization.id, getAgent, { input: { path: ["contractId"], equals: id } }) : [],
    editable ? prisma.supplier.findMany({ where: { organizationId: organization.id, OR: [{ status: { in: ["ACTIVE", "PENDING_APPROVAL"] } }, { id: c.supplierId ?? "" }] }, orderBy: { name: "asc" }, select: { id: true, name: true, status: true } }) : [],
  ]);
  const nameOf = (x: string | null) => approver.find(a => a.id === x)?.name ?? null, text = texts.find(t => t.versionNumber === c.currentVersion)?.body ?? "", old = compare ? texts.find(t => t.versionNumber === compare)?.body ?? null : null;
  const view = { ...c, approvedBy: nameOf(c.approvedById), approver: nameOf(c.approverId) }, supplier = c.supplier?.name ?? "the supplier";
  const checks = beforeApproval(c, text), ready = checks.every(i => i.done), sharable = beforeSharing(checks).every(i => i.done), gaps = gapsIn(text);
  const mayDecide = !!verdict?.allowed && (!c.approverId || c.approverId === profile.id || profile.role === "ADMIN"), end = ending(c);
  const signed = c.signatories.filter(s => s.status === "SIGNED").length, mine = c.signatories.find(s => s.party === "BUYER" && s.status === "PENDING" && s.email.toLowerCase() === profile.email.toLowerCase());
  const held = signing && vendorReadiness(c.supplier, { allowPending: c.type === "NDA" }).ready === false, declined = c.signatories.find(s => s.declineReason && s.status === "PENDING");
  const revisions = proposals.filter(a => a.tool === "propose_revision"), shown = proposals.filter(a => a.tool !== "propose_revision" || a === revisions.at(-1));
  const details = ([["Kind", contractType(c.type)], ["Value", c.value != null && money(Number(c.value), c.currency)], ["Starts", c.startDate && day(c.startDate)], ["Ends", c.endDate ? `${day(c.endDate)}${c.autoRenew ? ", then renews by itself" : ""}` : "No end date"], ["Notice to leave", `${c.noticeDays} days`], ["Owner", c.owner.name]] as [string, string | false | null][]).filter(([, v]) => v);
  const sides = [["SUPPLIER", supplier], ["BUYER", organization.name]] as const;
  const people = eligible.map(e => ({ id: e.id, name: e.name })), stuck = people.length === 0 && !(owner && profile.role === "ADMIN");
  const actionFirst = draft || talking || mayDecide || signing;

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8 print:max-w-none print:p-0">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <ContractStatusPill status={c.status} />
          <h1 className="mt-2 break-words text-2xl font-semibold text-gray-900">{c.title}</h1>
          <p className="mt-1 break-words text-sm text-gray-600">{contractHeadline(view)}{c.status === "TERMINATED" && c.terminationReason ? `: ${c.terminationReason}` : ""}</p>
        </div>
        <div className="text-sm text-gray-500 sm:text-right">
          {c.value != null && <p className="text-2xl font-semibold text-gray-900">{money(Number(c.value), c.currency)}</p>}
          <p className="mt-1">{c.contractNumber}{c.supplier && <>, {buyer ? <Link href={`/dashboard/suppliers/${c.supplier.id}`} className="text-brand underline-offset-2 hover:underline">{c.supplier.name}</Link> : c.supplier.name}</>}</p>
        </div>
      </header>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem] print:block">
        <div className="min-w-0 space-y-10">
          <div className="space-y-6 empty:hidden print:hidden">
            {shown.map(a => <AgentProposal key={a.id} id={a.id} by={getAgent(a.agentKey)?.title ?? "assistant"} says={describeAction(a)} before={a.tool === "propose_revision" ? text : undefined} />)}

            {buyer && draft && (
              <Panel title={ready ? "Ready for approval" : "What's left to do"}>
                <Facts facts={[...checks.map(i => ({ text: i.text, warn: !i.done })), ...(gaps.length ? [{ text: `Gaps still to fill in: ${gaps.slice(0, 4).join(", ")}${gaps.length > 4 ? ` and ${gaps.length - 4} more` : ""}`, warn: true }] : [])]} />
                <div className="mt-4 flex flex-wrap items-start gap-2.5">
                  {ready && !stuck && <AskToApprove id={c.id} people={people} />}
                  {sharable && <ShareDraft id={c.id} quiet={ready} />}
                </div>
                {ready && stuck && <p className="mt-3 text-sm text-gray-600">Nobody else here can approve it. Invite an Admin, Procurement or Approver first.</p>}
                {sharable && <p className="mt-3 text-sm text-gray-600">Sharing lets {supplier} read it, comment and suggest changes before anyone approves it.</p>}
              </Panel>
            )}
            {buyer && talking && (
              <Panel title={declined ? `${declined.name} declined to sign` : theirs ? "They sent changes" : `Waiting for ${supplier}`}>
                {declined && <p className="mt-2 max-w-[68ch] break-words text-sm text-gray-700">“{declined.declineReason}”</p>}
                <p className="mt-2 max-w-[68ch] text-sm text-gray-600">{theirs ? <>What changed is marked in the text below{c.versions[0].changeNote && <>. They wrote: “{c.versions[0].changeNote}”</>}. To accept it, ask for approval. Otherwise edit the text again, or write to them.</> : "They can comment and suggest changes from their link. When you're both happy with the text, ask for approval."}</p>
                {!ready && <Facts facts={checks.filter(i => !i.done).map(i => ({ text: i.text, warn: true }))} />}
                {ready && (stuck ? <p className="mt-3 text-sm text-gray-600">Nobody else here can approve it. Invite an Admin, Procurement or Approver first.</p> : <div className="mt-4"><AskToApprove id={c.id} people={people} /></div>)}
              </Panel>
            )}
            {approving && (
              <Panel title={mayDecide ? "Approve this contract?" : "Waiting for approval"}>
                {mayDecide ? <>
                  <p className="mt-1 text-sm text-gray-600">{owner ? "This is your own contract. You can decide it only because nobody else here can, and it's recorded as self-approved." : `${c.owner.name} is asking you to approve it.`}</p>
                  <Facts facts={approvalFacts(c, text)} />
                  <DecideContract id={c.id} signers={c.signatories.length} />
                </> : <p className="mt-1 text-sm text-gray-600">{view.approver ? `${view.approver} has been asked.` : `Any of these people can decide: ${people.map(p => p.name).join(", ") || "nobody yet"}.`} The text is locked until then.</p>}
                {owner && !mayDecide && <div className="mt-4"><TakeBack id={c.id} /></div>}
              </Panel>
            )}
            {buyer && signing && (
              <Panel title={held ? "Signing is on hold" : `Waiting for ${c.signatories.length - signed} more signature${c.signatories.length - signed === 1 ? "" : "s"}`}>
                <p className="mt-1 max-w-[68ch] text-sm text-gray-600">{held ? `${supplier} isn't an approved supplier right now, so nobody can sign until that's settled.` : mine ? "That includes yours. Use the link in your email, or have it sent again below." : "Everyone signs from their own emailed link. It comes into force when the last person signs."}</p>
                <div className="mt-4"><WithdrawContract id={c.id} signed={signed} /></div>
              </Panel>
            )}
            {buyer && active && end?.soon && (
              <Panel title={end.daysLeft < 0 ? "Past its end date" : `${c.autoRenew ? "Renews" : "Ends"} in ${end.daysLeft} day${end.daysLeft === 1 ? "" : "s"}`}>
                <p className="mt-1 text-sm text-gray-600">{end.noticePassed ? `The last day to give notice was ${day(end.noticeBy)}.` : `To leave or change the terms, give notice by ${day(end.noticeBy)}.`}{c.autoRenew ? " Unless someone does, it carries on by itself." : " If you want to carry on, start a new contract before then."}</p>
              </Panel>
            )}
          </div>

          <section id="agreement">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
              <Heading>The agreement</Heading>
              <p className="flex flex-wrap gap-x-4 text-sm text-gray-500"><span>Version {c.currentVersion}{c.versions[0]?.createdByName && `, ${c.versions[0].createdByName}`}</span>{text.trim() && <span className="print:hidden"><PrintButton /></span>}</p>
            </div>
            {old !== null && (
              <div className="mt-3 rounded-xl border border-brand/25 bg-white p-5 print:hidden">
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3"><h3 className="text-sm font-semibold text-gray-900">What changed since version {compare}</h3>{q.since && <Link scroll={false} href={`/dashboard/contracts/${c.id}`} className="text-sm font-medium text-brand underline-offset-2 hover:underline">Close</Link>}</div>
                <div tabIndex={0} role="region" aria-label="What changed" className="max-h-[28rem] overflow-y-auto"><TextChanges before={old} after={text} /></div>
              </div>
            )}
            {text.trim() ? <div tabIndex={0} role="region" aria-label="Contract text" className="mt-3 max-h-[40rem] overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-gray-200 bg-white px-5 py-6 text-sm leading-relaxed text-gray-900 sm:px-8 print:max-h-none print:overflow-visible print:border-0 print:p-0">{text}</div> : <p className="mt-3 rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">No text yet.</p>}
            {editable && (
              <div className="mt-4 flex flex-wrap items-start gap-2.5 print:hidden">
                <EditText id={c.id} body={text} version={c.currentVersion} live={talking} />
                {agents && !revisions.length && <AskAgent agent="contract-negotiator" input={{ contractId: c.id }} auto={q.draft === "1" && draft && !text.trim()} label={!text.trim() ? "Have the assistant write it" : theirs ? "Have the assistant check their changes" : "Ask the assistant to change it"} working={text.trim() ? "Reading it against your clause library." : "Writing a first draft."} ask={text.trim() ? "What should it do? (optional)" : "Anything it should know? (optional)"} />}
              </div>
            )}
          </section>

          <section>
            <Heading>Who signs</Heading>
            {c.signatories.length === 0 ? <p className="mt-2 text-sm text-gray-600">Nobody yet. It needs at least one person from each side.</p> : sides.map(([party, label]) => {
              const list = c.signatories.filter(s => s.party === party);
              return list.length > 0 && (
                <div key={party} className="mt-4">
                  <h3 className="text-sm text-gray-500">{label}</h3>
                  <ul className="mt-1.5 divide-y divide-gray-200 border-y border-gray-200">
                    {list.map(s => (
                      <li key={s.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-3.5">
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2 break-words text-sm font-medium text-gray-900">{s.name}{s.status === "SIGNED" && <TonePill label="Signed" tone="good" />}</p>
                          <p className="mt-0.5 break-words text-sm text-gray-500">{[s.title, s.email].filter(Boolean).join(", ")}</p>
                          {s.status === "SIGNED" && s.signedAt ? <p className="mt-0.5 break-words text-sm text-gray-700">Signed as {s.signedName}, <When at={s.signedAt.toISOString()} />, version {s.signedVersion}<span className="hidden print:block">Fingerprint of the text signed: <span className="break-all font-mono text-xs">{s.signedDocHash}</span></span></p>
                            : signing || (talking && party === "SUPPLIER") ? <p className={`mt-0.5 text-sm ${s.invitedAt ? "text-gray-700" : "text-red-700"}`}>{s.invitedAt ? `Link sent ${ago(s.invitedAt)}` : "The email with their link didn't go out"}</p> : null}
                        </div>
                        {buyer && s.status !== "SIGNED" && <div className="print:hidden"><SignerActions id={c.id} signer={{ id: s.id, name: s.name, email: s.email, sent: !!s.invitedAt }} canSend={signing || (talking && party === "SUPPLIER")} canRemove={draft || talking || approving} /></div>}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {buyer && (draft || talking || approving) && <div className="mt-4 print:hidden"><AddSigner id={c.id} supplier={c.supplier?.name ?? "the supplier"} us={c.signatories.some(s => s.party === "BUYER") ? null : { name: profile.name, email: profile.email }} them={c.supplier && !c.signatories.some(s => s.party === "SUPPLIER") ? { name: c.supplier.contactName ?? "", email: c.supplier.contactEmail ?? "" } : null} /></div>}
          </section>

          <section className="print:hidden">
            <Heading>Comments</Heading>
            {c.comments.length === 0 ? <p className="mt-2 text-sm text-gray-600">None yet.</p> : (
              <ol className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
                {c.comments.map(m => (
                  <li key={m.id} className="py-3.5">
                    <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm"><span className="font-medium text-gray-900">{m.authorName}</span>{m.authorType === "SUPPLIER" ? <span className="text-gray-500">{supplier}</span> : m.internal ? <TonePill label="Only your team" tone="quiet" /> : <TonePill label="Supplier can read it" tone="waiting" />}<span className="text-gray-500">{ago(m.createdAt)}</span></p>
                    <p className="mt-1 max-w-[68ch] whitespace-pre-line break-words text-sm text-gray-700">{m.body}</p>
                  </li>
                ))}
              </ol>
            )}
            {buyer && <WriteComment id={c.id} shared={talking || signing} supplier={c.supplier?.name ?? "The supplier"} />}
          </section>

          <section className="print:hidden">
            <Heading>Details</Heading>
            {c.description && <p className="mt-3 max-w-[68ch] whitespace-pre-line break-words text-sm text-gray-900">{c.description}</p>}
            <dl className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">{details.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-gray-500">{k}</dt><dd className="mt-0.5 break-words text-sm text-gray-900">{v}</dd></div>)}</dl>
            {editable && <div className="mt-5"><EditDetails id={c.id} choices={{ currencies: currenciesFor(c.currency), suppliers: suppliers.map(s => ({ id: s.id, name: s.name, ready: s.status === "ACTIVE" })) }} details={{ title: c.title, type: c.type, supplierId: c.supplierId ?? "", description: c.description ?? "", value: c.value == null ? "" : String(Number(c.value)), currency: c.currency, startDate: isoDay(c.startDate), endDate: isoDay(c.endDate), autoRenew: c.autoRenew, noticeDays: String(c.noticeDays) }} /></div>}
          </section>

          {buyer && <div className="print:hidden">{active ? <TerminateContract id={c.id} notice={c.noticeDays} /> : (draft || talking || approving || signing) && <CancelContract id={c.id} shared={talking || signing || c.signatories.some(s => s.party === "SUPPLIER" && s.invitedAt)} />}</div>}
        </div>

        <aside className={`space-y-10 lg:order-none print:hidden ${actionFirst ? "" : "order-first"}`}>
          <section><Heading>Progress</Heading><Progress items={contractJourney(view)} /></section>
          {c.versions.length > 1 && (
            <section>
              <Heading>Versions</Heading>
              <ul className="mt-3 space-y-3">
                {c.versions.slice(0, 12).map(v => (
                  <li key={v.versionNumber} className="text-sm">
                    <p className="break-words text-gray-900">Version {v.versionNumber}{v.changeNote && `: ${v.changeNote}`}</p>
                    <p className="text-gray-500">{v.createdByName ?? "Someone"}, {ago(v.createdAt)}{v.versionNumber < c.currentVersion && <>. <Link href={`/dashboard/contracts/${c.id}?since=${v.versionNumber}#agreement`} className="text-brand underline-offset-2 hover:underline">See what changed since</Link></>}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {buyer && <div className="hidden lg:block"><ActivityLog entity="CONTRACT" entityId={c.id} title="Activity" /></div>}
        </aside>
      </div>
    </div>
  );
}
