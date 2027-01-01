import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AccountCodeSection } from "@/components/AccountCodeSection";
import { ActivityLog } from "@/components/ActivityLog";
import { chartsFor } from "@/lib/account-codes-server";
import { Facts, Heading, Panel, Progress } from "@/components/RecordPage";
import { DecisionForm, SubmitDraft } from "@/components/RequisitionActions";
import { RequisitionStatusPill } from "@/components/StatusPill";
import { activeDelegators } from "@/lib/approval-delegation";
import { nobodyCanApprove, soleAdminSteps } from "@/lib/approval-matrix";
import { decisionFacts, exceptionFact, suppliersOn } from "@/lib/decision-facts";
import { ago, day, money } from "@/lib/format";
import { isPrivateKey, newSupplierOn } from "@/lib/intake/answers";
import { hasModule } from "@/lib/licensing";
import { howMuch, kindOf, LINE_ORDER, termsOf } from "@/lib/lines";
import { WITH_APPROVAL } from "@/lib/order-approval";
import { prisma } from "@/lib/prisma";
import { boughtAs, priceNow } from "@/lib/request-amount";
import { awardsFor } from "@/lib/request-awards";
import { canDecide, canSeeRequisition, currentStage } from "@/lib/requisition-access";
import { headline, journey } from "@/lib/requisition-journey";
import { IN_APPROVAL } from "@/lib/requisition-status";
import { getCurrentUser } from "@/lib/supabase/server";

export default async function RequisitionPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, result] = await Promise.all([params, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;

  const [req, covering] = await Promise.all([
    prisma.requisition.findFirst({
      where: { id, organizationId: organization.id },
      include: {
        requestor: { select: { name: true, department: true } },
        lineItems: { include: { supplier: { select: { id: true, name: true, status: true, riskLevel: true, portalInvitedAt: true, portalSubmittedAt: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
        approvalSteps: { include: { approver: { select: { name: true } } }, orderBy: { sequence: "asc" } },
        purchaseOrders: { select: { id: true, poNumber: true, status: true, expectedDelivery: true, totalAmount: true, taxAmount: true, currency: true, changes: WITH_APPROVAL.changes, supplier: { select: { name: true, status: true } }, lineItems: { orderBy: LINE_ORDER, select: { description: true, quantity: true, unit: true, pricingType: true, unitPrice: true, lineTotal: true } }, _count: { select: { lineItems: true } } }, orderBy: { createdAt: "asc" } },
        _count: { select: { lineItems: true } },
      },
    }),
    activeDelegators(profile.id),
  ]);
  if (!req || !canSeeRequisition(req, profile, covering)) notFound();

  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN";
  const own = req.requestorId === profile.id;
  const inApproval = (IN_APPROVAL as readonly string[]).includes(req.status);
  const alone = inApproval && (await soleAdminSteps(organization.id, profile, req.requestorId, currentStage(req.approvalSteps))).length > 0;
  const deciding = inApproval && (alone || canDecide(req, profile, covering));
  const stuck = own && inApproval && profile.role !== "ADMIN" && await nobodyCanApprove(organization.id, req.requestorId, req.approvalSteps.filter(s => s.status === "PENDING"));

  const [charts, facts, awards] = await Promise.all([
    chartsFor(organization.id, true),
    deciding ? decisionFacts(req, organization) : [],
    awardsFor(organization.id, [req]),
  ]);
  // What was ordered, or the quote that was chosen, once there is one. Until then, what was asked for.
  const award = awards.get(req.id) ?? null, price = priceNow(req, award), approved = Number(req.totalAmount);
  const live = req.purchaseOrders.filter(p => p.status !== "CANCELLED");
  const sold = price.from === "orders" ? live.flatMap(p => p.lineItems.map(l => ({ ...l, supplier: p.supplier?.name ?? null }))) : price.from === "quote" ? award!.lines.map(l => ({ ...l, supplier: award!.supplier })) : [];
  const bought = boughtAs(req.lineItems, sold);
  const source = price.from === "request" || (price.amount === approved && price.currency === req.currency) ? null
    : [price.from === "orders" ? `Price from ${live.map(p => p.poNumber).join(" and ")}` : `${award!.supplier}'s quote`, approved > 0 ? `${money(approved, req.currency)} was approved` : null].filter(Boolean).join(". ");

  const suppliers = suppliersOn(req.lineItems);

  const details = ([
    ["Category", req.category], [kindOf(req.lineItems) === "both" ? "Goods needed by" : "Needed by", req.requiredDate && day(req.requiredDate)], [kindOf(req.lineItems) === "services" ? "Where" : "Deliver to", req.deliveryLocation],
    ["Department", req.department], ["Business unit", req.businessUnit], ["Cost centre", req.costCenter], ["Project", req.project],
    ["Priority", req.priority === "HIGH" || req.priority === "CRITICAL" ? req.priority[0] + req.priority.slice(1).toLowerCase() : null],
    ...Object.entries((req.customFieldAnswers as Record<string, unknown> | null) ?? {}).filter(([k]) => !isPrivateKey(k)).map(([k, v]) => [sentence(k), v === true ? "Yes" : v === false ? "No" : v == null ? null : String(v)] as const),
  ] as [string, string | null][]).filter(([, v]) => v);
  const newSupplier = req.status === "DRAFT" ? newSupplierOn(req.customFieldAnswers) : null;
  const why = [req.businessJustification, req.description].filter((x, i, a) => x && a.indexOf(x) === i);
  const total = price.amount, tax = price.tax, subtotal = total - tax;
  const items = journey({ ...req, suppliers, award }, { orders: buyer, sourcing: buyer && hasModule(organization, "SOURCING") });

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2.5"><RequisitionStatusPill status={req.status} /><span className="text-sm text-gray-500">{req.requisitionNumber}</span></div>
          <h1 className="mt-2 break-words text-2xl font-semibold text-gray-900">{req.title}</h1>
          <p className="mt-1 text-sm text-gray-600">{headline({ ...req, award })}</p>
        </div>
        <div className="sm:text-right">
          <p className="text-2xl font-semibold text-gray-900">{total > 0 ? money(total, price.currency) : "No price yet"}</p>
          {source && <p className="mt-1 text-sm text-gray-500">{source}</p>}
          <p className="mt-1 text-sm text-gray-500">{req.requestor.name}{req.requestor.department ? `, ${req.requestor.department}` : ""}</p>
        </div>
      </header>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-10">
          {deciding && (
            <Panel title="Your decision">
              {alone && <p className="mt-1 text-sm text-gray-600">This is your own request. You can decide it only because nobody else here can, and it&apos;s recorded as self-approved. <Link href="/dashboard/admin?tab=people" className="font-medium text-brand underline-offset-2 hover:underline">Add someone</Link> to have a second person approve.</p>}
              {facts.length > 0 && <Facts facts={facts} />}
              <DecisionForm url={`/api/requisitions/${req.id}/approve`} />
            </Panel>
          )}
          {stuck && (
            <Panel title="Nobody else can approve this yet">
              <p className="mt-1 text-sm text-gray-600">You can&apos;t approve your own request, so it waits here until an Admin joins the workspace. They can approve it as soon as they sign in.</p>
            </Panel>
          )}
          {!deciding && inApproval && buyer && req.policyException && <Panel title="Flagged when it was submitted"><Facts facts={[exceptionFact(req)]} /></Panel>}
          {req.status === "DRAFT" && (own || buyer) && (
            <Panel title={req.intakeSource === "PUNCHOUT" ? "Check this cart, then submit it" : "Ready to submit?"}>
              <p className="mt-1 text-sm text-gray-600">Check the items below. Nobody is asked to approve anything until you submit.</p>
              {newSupplier && <p className="mt-2 text-sm text-gray-600">{newSupplier.name} is a new supplier. Their onboarding starts when you submit.</p>}
              <SubmitDraft requisitionId={req.id} />
              {own && <Link href={`/dashboard/intake/form?draft=${req.id}`} className="mt-3 inline-block text-sm font-medium text-brand underline-offset-2 hover:underline">Change it first</Link>}
            </Panel>
          )}
          {own && (req.status === "REJECTED" || (req.purchaseOrders.length > 0 && req.purchaseOrders.every(p => p.status === "CANCELLED"))) && (
            <Panel title="Still need this?">
              <p className="mt-1 text-sm text-gray-600">Raise it again and everything you entered is filled in, so you only change what was asked for.</p>
              <Link href={`/dashboard/intake/form?clone=${req.id}`} className="mt-4 inline-flex h-10 items-center rounded-lg bg-brand px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover">Raise it again</Link>
            </Panel>
          )}

          {why.length > 0 && <section><Heading>Why it&apos;s needed</Heading>{why.map((w, i) => <p key={i} className="mt-2 max-w-[68ch] whitespace-pre-line break-words text-sm leading-relaxed text-gray-700">{w}</p>)}</section>}

          <section>
            <Heading>{req.lineItems.length === 1 ? "1 item" : `${req.lineItems.length} items`}</Heading>
            <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
              {req.lineItems.map((l, i) => { const b = bought[i] ?? l, cur = bought[i] ? price.currency : req.currency; return (
                  <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3.5">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-gray-900">{l.description}</p>
                      <p className="mt-0.5 text-sm text-gray-500">{bought[i]?.supplier ?? l.supplier?.name ?? newSupplier?.name ?? "No supplier chosen"}{l.contractReference ? `, contract ${l.contractReference}` : ""}</p>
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
              <dt className="font-semibold text-gray-900">Total</dt><dd className="font-semibold text-gray-900">{total > 0 ? money(total, price.currency) : "No price yet"}</dd>
            </dl>
          </section>

          <AccountCodeSection on="request" id={req.id} charts={charts} lines={req.lineItems} chartId={req.chartOfAccountId} canChange={buyer && req.status !== "REJECTED" && req.status !== "CANCELLED"} />

          {details.length > 0 && (
            <section>
              <Heading>Details</Heading>
              <dl className="mt-3 grid gap-x-8 gap-y-4 sm:grid-cols-2">{details.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-gray-500">{k}</dt><dd className="mt-0.5 break-words text-sm text-gray-900">{v}</dd></div>)}</dl>
            </section>
          )}
        </div>

        <aside className={`space-y-10 lg:order-none ${deciding || req.status === "DRAFT" ? "" : "order-first"}`}>
          <section><Heading>Progress</Heading><Progress items={items} /></section>
          {buyer && <div className="hidden lg:block"><ActivityLog entity="REQUISITION" entityId={req.id} title="Activity" /></div>}
        </aside>
      </div>
      <p className="mt-10 text-xs text-gray-500">Raised {ago(req.createdAt)}{req.intakeSource === "CHATBOT" ? " with the assistant" : req.intakeSource === "PUNCHOUT" ? " from a supplier catalogue" : ""}.</p>
    </div>
  );
}

const sentence = (key: string) => { const s = key.replace(/_/g, " ").toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
