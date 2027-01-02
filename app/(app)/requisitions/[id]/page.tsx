import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AccountCodeSection } from "@/components/AccountCodeSection";
import { ActivityLog } from "@/components/ActivityLog";
import { chartsFor } from "@/lib/account-codes-server";
import { Facts, Heading, Panel, Progress } from "@/components/RecordPage";
import { CancelDraft, ContractChoice, DecisionForm, SubmitDraft, TakeBack } from "@/components/RequisitionActions";
import { AddFile, RemoveFile } from "@/components/RequestFiles";
import { OrderStatusPill, RequisitionStatusPill } from "@/components/StatusPill";
import { SupplierTable } from "@/components/SupplierTable";
import { Tabs } from "@/components/Tabs";
import { RequestRoute } from "@/components/RequestRoute";
import { branchesOf } from "@/lib/approval-branches";
import { activeDelegators } from "@/lib/approval-delegation";
import { nobodyCanApprove, soleAdminSteps } from "@/lib/approval-matrix";
import { decisionFacts, exceptionFact, suppliersOn } from "@/lib/decision-facts";
import { askedAt, firstOf, settingUp, statusOf, withApprovers } from "@/lib/before-approval";
import { ago, day, money, whose } from "@/lib/format";
import { isPrivateKey, newSupplierOn } from "@/lib/intake/answers";
import { hasModule } from "@/lib/licensing";
import { howMuch, kindOf, LINE_ORDER, termsOf } from "@/lib/lines";
import { WITH_APPROVAL } from "@/lib/order-approval";
import { prisma } from "@/lib/prisma";
import { boughtAs, priceNow } from "@/lib/request-amount";
import { awardsFor } from "@/lib/request-awards";
import { contractNews } from "@/lib/request-contract";
import { contractOpen } from "@/lib/request-contract-choice";
import { canDrop, canTakeBack } from "@/lib/requisition-withdraw";
import { bookedRows } from "@/lib/account-codes";
import { contractOnlyForServices } from "@/lib/part-quotes";
import { fileRights } from "@/lib/request-files";
import { canDecide, canSeeRequisition, currentStage, stepFor } from "@/lib/requisition-access";
import { headline, journey, STAGE } from "@/lib/requisition-journey";
import { peopleHere, withAsked } from "@/lib/step-people";
import { spell, timing, usualTimes } from "@/lib/step-times";
import { RequestSite } from "@/components/SitePick";
import { withSite, type SiteChoice } from "@/lib/supplier-sites";
import { siteChoices } from "@/lib/supplier-sites-server";
import { supplierRows, supplierSight } from "@/lib/supplier-table";
import { getCurrentUser } from "@/lib/supabase/server";

export default async function RequisitionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ id }, { tab: wanted }, result] = await Promise.all([params, searchParams, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;

  const [req, covering] = await Promise.all([
    prisma.requisition.findFirst({
      where: { id, organizationId: organization.id },
      include: {
        requestor: { select: { name: true, department: true } },
        lineItems: { include: { supplier: { select: { id: true, name: true, status: true, riskLevel: true, portalInvitedAt: true, portalSubmittedAt: true, approvedAt: true } }, site: { select: { id: true, name: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
        approvalSteps: { include: { approver: { select: { name: true } } }, orderBy: { sequence: "asc" } },
        purchaseOrders: { select: { id: true, supplierId: true, approvedTotal: true, poNumber: true, status: true, expectedDelivery: true, totalAmount: true, taxAmount: true, currency: true, changes: WITH_APPROVAL.changes, supplier: { select: { id: true, name: true, status: true, portalInvitedAt: true, portalSubmittedAt: true, approvedAt: true } }, site: { select: { name: true } }, lineItems: { orderBy: LINE_ORDER, select: { itemType: true, description: true, quantity: true, unit: true, pricingType: true, unitPrice: true, lineTotal: true } }, _count: { select: { lineItems: true } } }, orderBy: { createdAt: "asc" } },
        watchers: { select: { userId: true, why: true, user: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
        _count: { select: { lineItems: true, attachments: true } },
      },
    }),
    activeDelegators(profile.id),
  ]);
  if (!req || !canSeeRequisition(req, profile, covering)) notFound();

  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN";
  const own = req.requestorId === profile.id;
  const inApproval = withApprovers(req), waits = settingUp(req), first = firstOf(req.customFieldAnswers);
  const alone = inApproval && (await soleAdminSteps(organization.id, profile, req.requestorId, currentStage(req.approvalSteps))).length > 0;
  const deciding = inApproval && (alone || canDecide(req, profile, covering));
  const stuck = own && inApproval && profile.role !== "ADMIN" && await nobodyCanApprove(organization.id, req.requestorId, req.approvalSteps.filter(s => s.status === "PENDING"));

  const tabs = [["overview", "Overview"], ["form", "Request form"], ["purchase", "Purchase details"], ["documents", "Documents"], ["supplier", "Supplier"], ...(buyer ? [["activity", "Activity"]] : [])] as [string, string][];
  const tab = tabs.find(([k]) => k === wanted)?.[0] ?? "overview";
  const mine = deciding && !alone ? stepFor(currentStage(req.approvalSteps), profile, req.requestorId, covering) : null;

  const [here, charts, facts, awards, contract, event] = await Promise.all([
    peopleHere(organization.id),
    chartsFor(organization.id, true),
    deciding ? decisionFacts(req, organization) : [],
    awardsFor(organization.id, [req]),
    contractNews(organization.id, req),
    req.sourcingEventId && (waits || req.status === "APPROVED") ? prisma.sourcingEvent.findFirst({ where: { id: req.sourcingEventId, organizationId: organization.id }, select: { status: true, deadline: true, invites: { select: { status: true } } } }) : null,
  ]);
  // What was ordered, or the quote that was chosen, once there is one. Until then, what was asked for.
  const award = awards.get(req.id) ?? null, price = priceNow(req, award), approved = Number(req.totalAmount);
  const live = req.purchaseOrders.filter(p => p.status !== "CANCELLED");
  const sold = price.from === "orders" ? live.flatMap(p => p.lineItems.map(l => ({ ...l, supplier: p.supplier ? withSite(p.supplier.name, p.site) : null }))) : price.from === "quote" ? award!.lines.map(l => ({ ...l, supplier: award!.supplier })) : [];
  const bought = boughtAs(req.lineItems, sold);
  const settled = price.from === "request" && first?.asked !== undefined && (first.asked !== approved || first.askedIn !== req.currency), won = settled ? suppliersOn(req.lineItems.filter(l => first.quoted?.includes(l.id)))[0]?.name : null;
  const source = settled ? [won ? `Price from ${whose(won)} quote` : "", first.asked! > 0 ? `${money(first.asked!, first.askedIn ?? req.currency)} was asked for` : ""].filter(Boolean).join(". ") || null
    : price.from === "request" || (price.amount === approved && price.currency === req.currency) ? null
    : [price.from === "orders" ? `Price from ${live.map(p => p.poNumber).join(" and ")}` : `${whose(award!.supplier)} quote`, approved > 0 ? `${money(approved, req.currency)} was ${waits ? "asked for" : "approved"}` : null].filter(Boolean).join(". ");

  const suppliers = suppliersOn(req.lineItems);

  const supplierIds = [...new Set([...suppliers.map(s => s.id), ...req.purchaseOrders.map(p => p.supplierId), award?.supplierId].filter((x): x is string => !!x))], sight = supplierSight(organization, profile.role);
  // Until there's an order, it can still be moved to another of the supplier's sites.
  const movable = tab === "purchase" && (buyer || own) && (inApproval || waits || req.status === "DRAFT") && !req.requireSourcing && req.purchaseOrders.length === 0;
  const [files, involved, choices] = await Promise.all([
    tab === "documents" ? prisma.attachment.findMany({ where: { requisitionId: req.id }, orderBy: { uploadedAt: "desc" } }) : [],
    tab === "supplier" && supplierIds.length ? supplierRows(organization.id, sight, { where: { id: { in: supplierIds } }, orderBy: [{ name: "asc" }] }) : [],
    movable ? siteChoices(organization.id, false, suppliers.map(s => s.id)) : ({} as Record<string, SiteChoice>),
  ]);
  const places: { supplier: { id: string; name: string }; from: string | null; items: string[] }[] = [];
  for (const l of req.lineItems) if (l.supplier && choices[l.supplier.id]) { const p = places.find(x => x.supplier.id === l.supplierId && x.from === l.siteId); if (p) p.items.push(l.description); else places.push({ supplier: l.supplier, from: l.siteId, items: [l.description] }); }
  const { mayAdd, mayRemove } = fileRights(req, profile);

  const details = ([
    ["Category", req.category], [kindOf(req.lineItems) === "both" ? "Goods needed by" : "Needed by", req.requiredDate && day(req.requiredDate)], [kindOf(req.lineItems) === "services" ? "Where" : "Deliver to", req.deliveryLocation],
    ["Department", req.department], ["Business unit", req.businessUnit], ["Cost centre", req.costCenter], ["Project", req.project],
    ["Priority", req.priority === "HIGH" || req.priority === "CRITICAL" ? req.priority[0] + req.priority.slice(1).toLowerCase() : null],
    ...Object.entries((req.customFieldAnswers as Record<string, unknown> | null) ?? {}).filter(([k]) => !isPrivateKey(k)).map(([k, v]) => [sentence(k), v === true ? "Yes" : v === false ? "No" : v == null ? null : String(v)] as const),
  ] as [string, string | null][]).filter(([, v]) => v);
  // A supplier who was turned down or stopped can't be ordered from, so there's no point in submitting it as it is.
  const barred = req.status === "DRAFT" ? suppliers.find(s => s.status === "BLOCKED" || s.status === "INACTIVE") : undefined;
  const newSupplier = req.status === "DRAFT" ? newSupplierOn(req.customFieldAnswers) : null;
  const why = [req.businessJustification, req.description].filter((x, i, a) => x && a.indexOf(x) === i);
  const total = price.amount, tax = price.tax, subtotal = total - tax;
  const quotes = event && { status: event.status, asked: event.invites.length, received: event.invites.filter(i => i.status === "SUBMITTED").length, due: event.deadline };
  const told = { ...req, approvalSteps: withAsked(req.approvalSteps, here, { id: req.requestorId, name: req.requestor.name }), award, contract, quotes, suppliers: suppliersOn([...req.lineItems, ...req.purchaseOrders]) };
  const items = journey(told, { orders: buyer, sourcing: buyer && hasModule(organization, "SOURCING") });

  // Only while it's being approved: how long these steps take here, from the last half year.
  const past = tab === "overview" && (inApproval || waits) ? await prisma.requisition.findMany({
    where: { organizationId: organization.id, id: { not: req.id }, submittedAt: { gte: new Date(new Date().getTime() - 183 * 864e5) }, approvalSteps: { some: { status: "APPROVED" } } }, orderBy: { submittedAt: "desc" }, take: 300,
    select: { submittedAt: true, customFieldAnswers: true, approvalSteps: { select: { sequence: true, stepType: true, stepLabel: true, status: true, decidedAt: true } } },
  }) : [];
  const times = timing(items, usualTimes(past)), decided = req.approvalSteps.filter(s => s.status === "APPROVED" && s.decidedAt).map(s => s.decidedAt!.getTime()), late = items.filter(i => times.notes[i.key]?.slow).map(i => i.title);
  const summary = !req.submittedAt ? null : waits ? `Submitted ${ago(req.submittedAt)}` : inApproval ? (late.length ? `${late.join(" and ")} ${late.length > 1 ? "are" : "is"} taking longer than usual` : times.likely ? `Likely approved around ${day(times.likely)}` : `${first ? "Sent to its approvers" : "Submitted"} ${ago(askedAt(req)!)}`)
    : (req.status === "APPROVED" || req.status === "PO_CREATED") && decided.length ? `Approved in ${spell(Math.max(0, Math.max(...decided) - askedAt(req)!.getTime()))}` : null;
  const small = inApproval && times.likely ? "Going by how long these steps usually take here" : undefined;
  const at = (key: string) => `/requisitions/${req.id}${key === "overview" ? "" : `?tab=${key}`}`;
  const count: Record<string, number> = { documents: req._count.attachments + live.filter(p => p.status !== "DRAFT").length };
  const names = [...new Set([...live.map(p => p.supplier && withSite(p.supplier.name, p.site)), award?.supplier, ...req.lineItems.map(l => l.supplier && !live.some(p => p.supplierId === l.supplierId) && l.supplier.name !== award?.supplier && withSite(l.supplier.name, l.site)), newSupplier?.name].filter((n): n is string => !!n))];
  const booked = bookedRows(charts, req.lineItems, req.chartOfAccountId);
  const glance = ([
    ["Asked for by", `${req.requestor.name}${req.requestor.department ? `, ${req.requestor.department}` : ""}`], ["Supplier", names.join(", ") || "Not chosen yet"], ["Category", req.category],
    ["Needed by", req.requiredDate && day(req.requiredDate)], [kindOf(req.lineItems) === "services" ? "Where" : "Deliver to", req.deliveryLocation], ...booked.rows, ["Cost centre", booked.centre ? null : req.costCenter], ["Kept informed", req.watchers.map(w => w.user.name).join(", ")],
  ] as [string, string | null][]).filter(([, v]) => v);
  const totalText = total > 0 ? money(total, price.currency) : "No price yet";

  return (
    <div className="max-w-[92rem] px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2.5"><RequisitionStatusPill status={statusOf(req)} /><span className="text-sm text-gray-500">{req.requisitionNumber}</span></div>
          <h1 className="mt-2 break-words text-2xl font-semibold text-gray-900">{req.title}</h1>
          <p className="mt-1 text-sm text-gray-600">{headline(told)}</p>
        </div>
        <div className="sm:text-right">
          <p className="text-2xl font-semibold text-gray-900">{totalText}</p>
          {source && <p className="mt-1 text-sm text-gray-500">{source}</p>}
        </div>
      </header>

      <div className="mt-6"><Tabs label="Parts of this request" tabs={tabs.map(([k, label]) => ({ label, href: at(k), on: k === tab, count: count[k] }))} /></div>

      {tab === "overview" && (
        <>
          <section aria-labelledby="progress" className={`mt-5 ${deciding || req.status === "DRAFT" ? "max-md:hidden" : ""}`}>
            <h2 id="progress" className="sr-only">Progress</h2>
            <div className="hidden md:block"><RequestRoute items={items} notes={times.notes} summary={summary} small={small} /></div>
            <div className="rounded-xl border border-gray-200 bg-white px-5 pb-5 pt-1 md:hidden">{summary && <p className="mt-4 text-sm font-medium text-gray-900">{summary}</p>}<Progress items={items} /></div>
          </section>

          <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_21rem]">
            <div className="min-w-0 space-y-10">
              {deciding && (
                <Panel title={mine && branchesOf(currentStage(req.approvalSteps)).length > 1 ? `Your decision: ${mine.stepLabel || STAGE[mine.stepType]}` : "Your decision"}>
                  {alone && <p className="mt-1 text-sm text-gray-600">This is your own request. You can decide it only because nobody else here can, and it&apos;s recorded as self-approved. <Link href="/settings?tab=people" className="font-medium text-brand underline-offset-2 hover:underline">Add someone</Link> to have a second person approve.</p>}
                  {facts.length > 0 && <Facts facts={facts} />}
                  <DecisionForm key={mine?.id} stepId={mine?.id} url={`/api/requisitions/${req.id}/approve`} />
                </Panel>
              )}
              {stuck && (
                <Panel title="Nobody else can approve this yet">
                  <p className="mt-1 text-sm text-gray-600">You can&apos;t approve your own request, so it waits here until an Admin joins the workspace. They can approve it as soon as they sign in.</p>
                </Panel>
              )}
              {!deciding && (inApproval || waits) && buyer && req.policyException && <Panel title="Flagged when it was submitted"><Facts facts={[exceptionFact(req)]} /></Panel>}
              {req.status === "DRAFT" && (own || buyer) && (
                <Panel title={barred ? "Choose another supplier" : req.intakeSource === "PUNCHOUT" ? "Check this cart, then submit it" : "Ready to submit?"}>
                  <p className="mt-1 text-sm text-gray-600">{barred ? `${barred.name} isn't a supplier you can buy from. Choose someone else, or ask Procurement to find one. Everything else you entered is still here.` : "Check the items below. Nobody is asked to approve anything until you submit."}</p>
                  {newSupplier && <p className="mt-2 text-sm text-gray-600">{newSupplier.name} is a new supplier. They&apos;re approved as a supplier first, and then this goes to your approvers.</p>}
                  {!barred && <SubmitDraft requisitionId={req.id} />}
                  <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
                    {own && <Link href={`/intake/form?draft=${req.id}`} className={barred ? "inline-flex h-10 items-center rounded-lg bg-brand px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover" : "text-sm font-medium text-brand underline-offset-2 hover:underline"}>{barred ? "Change the supplier" : "Change it first"}</Link>}
                    {canDrop(req, profile) && <CancelDraft requisitionId={req.id} />}
                  </div>
                </Panel>
              )}
              {own && (req.status === "REJECTED" || (req.purchaseOrders.length > 0 && req.purchaseOrders.every(p => p.status === "CANCELLED"))) && (
                <Panel title="Still need this?">
                  <p className="mt-1 text-sm text-gray-600">Raise it again and everything you entered is filled in, so you only change what was asked for.</p>
                  <Link href={`/intake/form?clone=${req.id}`} className="mt-4 inline-flex h-10 items-center rounded-lg bg-brand px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover">Raise it again</Link>
                </Panel>
              )}
              {why.length > 0 && <Why words={why} />}
              <section>
                <div className="flex flex-wrap items-baseline justify-between gap-x-6"><Heading>{req.lineItems.length === 1 ? "1 item" : `${req.lineItems.length} items`}</Heading><Link href={at("purchase")} className="text-sm font-medium text-brand underline-offset-2 hover:underline">Purchase details</Link></div>
                <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
                  {req.lineItems.slice(0, BRIEF).map((l, i) => { const b = bought[i] ?? l, cur = bought[i] ? price.currency : req.currency; return (
                    <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3 text-sm">
                      <div className="min-w-0"><p className="break-words font-medium text-gray-900">{l.description}</p><p className="mt-0.5 break-words text-gray-500">{bought[i]?.supplier ?? (l.supplier && withSite(l.supplier.name, l.site)) ?? newSupplier?.name ?? "No supplier chosen"}{l.partNumber ? `, part number ${l.partNumber}` : ""}</p></div>
                      <div className="text-right"><p className="font-medium text-gray-900">{Number(b.lineTotal) > 0 ? money(Number(b.lineTotal), cur) : "No price yet"}</p><p className="mt-0.5 text-gray-500">{l.pricingType === "AMOUNT" ? "Fixed price" : Number(b.unitPrice) > 0 ? `${howMuch(b)} × ${money(Number(b.unitPrice), cur)}` : howMuch(b)}</p></div>
                    </li>
                  ); })}
                </ul>
                {req.lineItems.length > BRIEF && <p className="mt-2 text-sm text-gray-500">And {req.lineItems.length - BRIEF} more.</p>}
              </section>
            </div>
            <aside className="space-y-10">
              {(deciding || req.status === "DRAFT") && <section className="md:hidden"><Heading>Progress</Heading><Progress items={items} /></section>}
              <section><Heading>At a glance</Heading><dl className="mt-3 space-y-3">{glance.map(([k, v]) => <div key={k}><dt className="text-sm text-gray-500">{k}</dt><dd className="mt-0.5 break-words text-sm text-gray-900">{v}</dd></div>)}</dl></section>
              {buyer && hasModule(organization, "CONTRACTS") && contractOpen(req) && (
                <section><Heading>Contract</Heading>
                  <p className="mt-2 text-sm text-gray-600">{req.requireContract ? (contractOnlyForServices(req.customFieldAnswers) ? "The services on it are large enough to need a signed contract before they're ordered." : "Nothing is ordered until the supplier has a signed contract.") : "It can be ordered without a signed contract."}</p>
                  <ContractChoice key={String(req.requireContract)} requisitionId={req.id} needed={req.requireContract} mayWaive={profile.role === "ADMIN"} />
                </section>
              )}
              {canTakeBack(req, profile) && (
                <section><Heading>{own ? "Need to change something?" : "Send it back"}</Heading>
                  <p className="mt-2 text-sm text-gray-600">{own ? "Take it back while it's still waiting. It becomes a draft you can change, submit again or cancel." + (waits && req.sourcingEventId ? " Suppliers who were asked to quote are told it's off." : "") : `It becomes ${req.requestor.name}'s draft again. Once it's submitted, today's rules decide who approves it.`}</p>
                  <TakeBack requisitionId={req.id} approved={req.approvalSteps.some(s => s.status === "APPROVED")} />
                </section>
              )}
            </aside>
          </div>
        </>
      )}

      {tab === "form" && (
        <div className="mt-8 max-w-4xl space-y-10">
          {why.length > 0 && <Why words={why} />}
          {details.length > 0 ? (
            <section>
              <Heading>Details</Heading>
              <dl className="mt-3 grid gap-x-8 gap-y-4 sm:grid-cols-2">{details.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-gray-500">{k}</dt><dd className="mt-0.5 break-words text-sm text-gray-900">{v}</dd></div>)}</dl>
            </section>
          ) : why.length === 0 && <p className="text-sm text-gray-600">Nothing else was filled in.</p>}
        </div>
      )}

      {tab === "purchase" && (
        <div className="mt-8 max-w-4xl space-y-10">
          <section>
            <Heading>{req.lineItems.length === 1 ? "1 item" : `${req.lineItems.length} items`}</Heading>
            <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
              {req.lineItems.map((l, i) => { const b = bought[i] ?? l, cur = bought[i] ? price.currency : req.currency; return (
                  <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3.5">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-gray-900">{l.description}</p>
                      <p className="mt-0.5 text-sm text-gray-500">{bought[i]?.supplier ?? (l.supplier && withSite(l.supplier.name, l.site)) ?? newSupplier?.name ?? "No supplier chosen"}{l.contractReference ? `, contract ${l.contractReference}` : ""}</p>
                      {termsOf(l).map(t => <p key={t} className="mt-0.5 whitespace-pre-line break-words text-sm text-gray-500">{t}</p>)}
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-medium text-gray-900">{Number(b.lineTotal) > 0 ? money(Number(b.lineTotal), cur) : "No price yet"}</p>
                      <p className="mt-0.5 text-sm text-gray-500">{l.pricingType === "AMOUNT" ? "Fixed price" : Number(b.unitPrice) > 0 ? `${howMuch(b)} × ${money(Number(b.unitPrice), cur)}` : howMuch(b)}</p>
                    </div>
                  </li>
              ); })}
            </ul>
            <dl className="ml-auto mt-3 grid w-fit grid-cols-[auto_auto] gap-x-8 gap-y-1 text-right text-sm">
              {tax > 0 && <><dt className="text-gray-500">Before tax</dt><dd className="text-gray-700">{money(subtotal, price.currency)}</dd><dt className="text-gray-500">Tax</dt><dd className="text-gray-700">{money(tax, price.currency)}</dd></>}
              <dt className="font-semibold text-gray-900">Total</dt><dd className="font-semibold text-gray-900">{totalText}</dd>
            </dl>
          </section>
          <AccountCodeSection on="request" id={req.id} charts={charts} lines={req.lineItems} chartId={req.chartOfAccountId} canChange={buyer && req.status !== "REJECTED" && req.status !== "CANCELLED"} />
          {places.length > 0 && (
            <section>
              <Heading>Which site it&apos;s ordered from</Heading>
              <div className="mt-3 divide-y divide-gray-200 border-y border-gray-200">{places.map(p => <RequestSite key={`${p.supplier.id}|${p.from}`} requestId={req.id} supplier={p.supplier} from={p.from} choice={choices[p.supplier.id]} deliverTo={req.deliveryLocation} items={p.items.length === req.lineItems.length ? "Everything on this request" : p.items.join(", ")} />)}</div>
            </section>
          )}
          <section>
            <Heading>Orders</Heading>
            {req.purchaseOrders.length === 0 ? <p className="mt-1 text-sm text-gray-600">None yet.</p> : (
              <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">{req.purchaseOrders.map(p => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3 text-sm">
                  <span className="min-w-0"><span className="font-medium text-gray-900">{buyer ? <Link href={`/purchase-orders/${p.id}`} className="text-brand underline-offset-2 hover:underline">{p.poNumber}</Link> : p.poNumber}</span><span className="ml-2 text-gray-500">{p.supplier ? withSite(p.supplier.name, p.site) : "No supplier chosen"}</span></span>
                  <span className="flex items-center gap-4"><OrderStatusPill status={p.status} order={{ ...p, requisition: req }} /><span className="font-medium text-gray-900">{Number(p.totalAmount) > 0 ? money(Number(p.totalAmount), p.currency) : "No price yet"}</span></span>
                </li>
              ))}</ul>
            )}
          </section>
        </div>
      )}

      {tab === "documents" && (
        <div className="mt-8 max-w-4xl space-y-10">
          <section>
            <Heading>Files</Heading>
            {files.length === 0 ? <p className="mt-1 text-sm text-gray-600">No files have been added.</p> : (
              <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">{files.map(f => (
                <li key={f.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3 text-sm"><span className="min-w-0"><a href={`/api/requisitions/${req.id}/attachments/${f.id}`} target="_blank" rel="noreferrer" className="break-words font-medium text-brand underline-offset-2 hover:underline">{f.fileName}</a><span className="ml-2 text-gray-500">Added {ago(f.uploadedAt)}</span></span>{mayRemove && <RemoveFile requestId={req.id} fileId={f.id} name={f.fileName} />}</li>
              ))}</ul>
            )}
            {mayAdd && <AddFile requestId={req.id} />}
            {mayAdd && <p className="mt-2 text-sm text-gray-500">Everyone who can open this request can read its files. {mayRemove ? "You can remove them until it's submitted." : "A file can't be taken back once it's added."}</p>}
          </section>
          {live.some(p => p.status !== "DRAFT") && (
            <section>
              <Heading>Orders sent</Heading>
              <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">{live.filter(p => p.status !== "DRAFT").map(p => <li key={p.id} className="py-3 text-sm"><a href={`/api/purchase-orders/${p.id}/download`} target="_blank" rel="noreferrer" className="font-medium text-brand underline-offset-2 hover:underline">{p.poNumber}</a><span className="ml-2 text-gray-500">{p.supplier?.name}</span></li>)}</ul>
            </section>
          )}
        </div>
      )}

      {tab === "supplier" && (
        <div className="mt-8">
          {involved.length > 0 ? <SupplierTable rows={involved} sight={sight} />
            : <p className="text-sm text-gray-600">{newSupplier ? `${newSupplier.name} is a new supplier. They're added when this is submitted.` : award ? `${award.supplier} was chosen.` : req.requireSourcing || req.sourcingEventId ? "No supplier has been chosen yet. Suppliers quote first." : "No supplier has been chosen yet."}</p>}
        </div>
      )}

      {tab === "activity" && buyer && <div className="mt-8 max-w-3xl"><ActivityLog entity="REQUISITION" entityId={req.id} title="Activity" /></div>}

      <p className="mt-10 text-xs text-gray-500">Raised {ago(req.createdAt)}{req.intakeSource === "CHATBOT" ? " with the assistant" : req.intakeSource === "PUNCHOUT" ? " from a supplier catalogue" : ""}.</p>
    </div>
  );
}

/** How many items the overview lists before pointing to the rest. */
const BRIEF = 6;
const Why = ({ words }: { words: (string | null)[] }) => <section><Heading>Why it&apos;s needed</Heading>{words.map((w, i) => <p key={i} className="mt-2 max-w-[68ch] whitespace-pre-line break-words text-sm leading-relaxed text-gray-700">{w}</p>)}</section>;
const sentence = (key: string) => { const s = key.replace(/_/g, " ").toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
