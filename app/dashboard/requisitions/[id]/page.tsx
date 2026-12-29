import type { ReactNode } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AlertTriangle, Check, X } from "lucide-react";
import { ActivityLog } from "@/components/ActivityLog";
import { DecisionForm, SubmitDraft } from "@/components/RequisitionActions";
import { RequisitionStatusPill } from "@/components/StatusPill";
import { activeDelegators } from "@/lib/approval-delegation";
import { checkBudgets } from "@/lib/budget";
import { ago, day, money, moneyShort } from "@/lib/format";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { canDecide, canSeeRequisition } from "@/lib/requisition-access";
import { headline, journey, type JourneyItem } from "@/lib/requisition-journey";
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
        lineItems: { include: { supplier: { select: { id: true, name: true, status: true, riskLevel: true } } }, orderBy: { createdAt: "asc" } },
        approvalSteps: { include: { approver: { select: { name: true } } }, orderBy: { sequence: "asc" } },
        purchaseOrders: { select: { id: true, poNumber: true, status: true, expectedDelivery: true, supplier: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
      },
    }),
    activeDelegators(profile.id),
  ]);
  if (!req || !canSeeRequisition(req, profile, covering)) notFound();

  const buyer = profile.role === "PROCUREMENT" || profile.role === "ADMIN";
  const own = req.requestorId === profile.id;
  const inApproval = (IN_APPROVAL as readonly string[]).includes(req.status);
  const deciding = inApproval && canDecide(req.approvalSteps, profile, covering);
  const total = Number(req.totalAmount);

  const coaIds = [...new Set(req.lineItems.map(l => l.glCoaId).filter((x): x is string => !!x))];
  const [coas, budgets] = await Promise.all([
    coaIds.length ? prisma.chartOfAccount.findMany({ where: { id: { in: coaIds }, organizationId: organization.id }, select: { id: true, name: true } }) : [],
    // What approving would do to the budget, for the person deciding (this request isn't counted twice).
    deciding ? checkBudgets({ organizationId: organization.id, amount: total, currency: req.currency, department: req.department, costCenter: req.costCenter, category: req.category, excludeRequisitionId: req.id }) : null,
  ]);
  const coaName = new Map(coas.map(c => [c.id, c.name] as const));

  const suppliers = [...new Map(req.lineItems.filter(l => l.supplier).map(l => [l.supplier!.id, l.supplier!])).values()];
  const facts: { text: string; warn: boolean }[] = [
    ...(req.policyException ? [{ warn: true, text: req.policyExceptionNote || "Raised as an exception to policy." }] : []),
    ...(budgets?.checks ?? []).map(b => ({ warn: b.verdict.status !== "OK", text: b.verdict.status === "OVER" ? `Puts the ${b.name} budget over by ${moneyShort(b.verdict.overBy, req.currency)}.` : `Uses the ${b.name} budget up to ${Math.round(b.verdict.pct)}% of ${moneyShort(b.verdict.amount, req.currency)}.` })),
    ...suppliers.filter(s => s.riskLevel === "HIGH" || s.riskLevel === "CRITICAL" || s.status !== "ACTIVE").map(s => ({ warn: true, text: s.status !== "ACTIVE" ? `${s.name} isn't an approved supplier yet, so an order can't be sent to them.` : `${s.name} is rated ${s.riskLevel!.toLowerCase()} risk.` })),
    ...(req.requireSourcing ? [{ warn: false, text: "Suppliers will be asked to quote before anything is ordered." }] : []),
  ];

  const details = ([
    ["Category", req.category], ["Needed by", req.requiredDate && day(req.requiredDate)], ["Deliver to", req.deliveryLocation],
    ["Department", req.department], ["Business unit", req.businessUnit], ["Cost centre", req.costCenter], ["Project", req.project],
    ["Priority", req.priority === "HIGH" || req.priority === "CRITICAL" ? req.priority[0] + req.priority.slice(1).toLowerCase() : null],
    ...Object.entries((req.customFieldAnswers as Record<string, unknown> | null) ?? {}).map(([k, v]) => [sentence(k), v === true ? "Yes" : v === false ? "No" : v == null ? null : String(v)] as const),
  ] as [string, string | null][]).filter(([, v]) => v);
  const why = [req.businessJustification, req.description].filter((x, i, a) => x && a.indexOf(x) === i);
  const subtotal = req.lineItems.reduce((s, l) => s + Number(l.lineTotal), 0), tax = Number(req.taxAmount);
  const items = journey(req, { orders: buyer, sourcing: buyer && hasModule(organization, "SOURCING") });

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2.5"><RequisitionStatusPill status={req.status} /><span className="text-sm text-gray-500">{req.requisitionNumber}</span></div>
          <h1 className="mt-2 break-words text-2xl font-semibold text-gray-900">{req.title}</h1>
          <p className="mt-1 text-sm text-gray-600">{headline(req)}</p>
        </div>
        <div className="sm:text-right">
          <p className="text-2xl font-semibold text-gray-900">{money(total, req.currency)}</p>
          <p className="mt-1 text-sm text-gray-500">{req.requestor.name}{req.requestor.department ? `, ${req.requestor.department}` : ""}</p>
        </div>
      </header>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-10">
          {deciding && (
            <Panel title="Your decision">
              {facts.length > 0 && <Facts facts={facts} />}
              <DecisionForm requisitionId={req.id} />
            </Panel>
          )}
          {!deciding && inApproval && buyer && req.policyException && <Panel title="Flagged when it was submitted"><Facts facts={facts.slice(0, 1)} /></Panel>}
          {req.status === "DRAFT" && (own || buyer) && (
            <Panel title={req.intakeSource === "PUNCHOUT" ? "Check this cart, then submit it" : "Ready to submit?"}>
              <p className="mt-1 text-sm text-gray-600">Check the items below. Nobody is asked to approve anything until you submit.</p>
              <SubmitDraft requisitionId={req.id} />
            </Panel>
          )}
          {req.status === "REJECTED" && own && (
            <Panel title="Still need this?">
              <p className="mt-1 text-sm text-gray-600">Raise it again and everything you entered is filled in, so you only change what was asked for.</p>
              <Link href={`/dashboard/intake/form?clone=${req.id}`} className="mt-4 inline-flex h-10 items-center rounded-lg bg-brand px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover">Raise it again</Link>
            </Panel>
          )}

          {why.length > 0 && <section><Heading>Why it&apos;s needed</Heading>{why.map((w, i) => <p key={i} className="mt-2 max-w-[68ch] whitespace-pre-line break-words text-sm leading-relaxed text-gray-700">{w}</p>)}</section>}

          <section>
            <Heading>{req.lineItems.length === 1 ? "1 item" : `${req.lineItems.length} items`}</Heading>
            <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
              {req.lineItems.map(l => {
                const gl = l.glCoding ? Object.values(l.glCoding as Record<string, string>).join(" - ") : l.glAccount;
                const coa = l.glCoaId ? coaName.get(l.glCoaId) : null;
                return (
                  <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-3.5">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-gray-900">{l.description}</p>
                      <p className="mt-0.5 text-sm text-gray-500">{l.supplier?.name ?? "No supplier chosen"}{l.contractReference ? `, contract ${l.contractReference}` : ""}</p>
                      {(gl || coa) && <p className="mt-0.5 break-words text-xs text-gray-500">{coa ? `${coa} ` : ""}{gl && <span className="font-mono">{gl}</span>}</p>}
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-medium text-gray-900">{money(Number(l.lineTotal), req.currency)}</p>
                      <p className="mt-0.5 text-sm text-gray-500">{l.pricingType === "AMOUNT" ? "Fixed amount" : `${Number(l.quantity)}${l.unit ? ` ${l.unit}` : ""} × ${money(Number(l.unitPrice), req.currency)}`}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
            <dl className="ml-auto mt-3 grid w-fit grid-cols-[auto_auto] gap-x-8 gap-y-1 text-right text-sm">
              {tax > 0 && <><dt className="text-gray-500">Before tax</dt><dd className="text-gray-700">{money(subtotal, req.currency)}</dd><dt className="text-gray-500">Tax</dt><dd className="text-gray-700">{money(tax, req.currency)}</dd></>}
              <dt className="font-semibold text-gray-900">Total</dt><dd className="font-semibold text-gray-900">{money(total, req.currency)}</dd>
            </dl>
          </section>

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
const Heading = ({ children }: { children: ReactNode }) => <h2 className="text-base font-semibold text-gray-900">{children}</h2>;
const Panel = ({ title, children }: { title: string; children: ReactNode }) => <section className="rounded-xl border border-brand/25 bg-white p-5"><Heading>{title}</Heading>{children}</section>;

function Facts({ facts }: { facts: { text: string; warn: boolean }[] }) {
  return (
    <ul className="mt-3 space-y-2">
      {facts.map((f, i) => (
        <li key={i} className="flex gap-2.5 text-sm">
          {f.warn ? <AlertTriangle aria-label="Warning" className="mt-0.5 size-4 shrink-0 text-amber-600" /> : <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-moss" />}
          <span className={f.warn ? "text-gray-900" : "text-gray-600"}>{f.text}</span>
        </li>
      ))}
    </ul>
  );
}

function Progress({ items }: { items: JourneyItem[] }) {
  return (
    <ol className="mt-4">
      {items.map((s, i) => (
        <li key={s.key} aria-current={s.state === "now" ? "step" : undefined} className="relative flex gap-3 pb-5 last:pb-0">
          {i < items.length - 1 && <span aria-hidden="true" className={`absolute bottom-0 left-[9px] top-5 w-0.5 ${s.state === "done" ? "bg-brand" : "bg-gray-200"}`} />}
          <span aria-hidden="true" className={`relative mt-px flex size-5 shrink-0 items-center justify-center rounded-full ${s.state === "done" ? "bg-brand text-white" : s.state === "now" ? "border-[5px] border-brand bg-white" : s.state === "stopped" ? "bg-red-600 text-white" : "border-2 border-gray-300 bg-white"}`}>
            {s.state === "done" && <Check className="size-3" strokeWidth={3} />}{s.state === "stopped" && <X className="size-3" strokeWidth={3} />}
          </span>
          <div className="min-w-0 text-sm">
            <p className={s.state === "next" ? "text-gray-500" : "font-medium text-gray-900"}>{s.href ? <Link href={s.href} className="text-brand underline-offset-2 hover:underline">{s.title}</Link> : s.title}</p>
            {s.detail && <p className="break-words text-gray-500">{s.detail}</p>}
            {s.quote && <p className="mt-1 break-words text-gray-700">“{s.quote}”</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}
