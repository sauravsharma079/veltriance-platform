import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { approvalRows, currentManager } from "@/lib/approval-matrix";
import { problem } from "@/lib/errors";
import { approvalWords } from "@/lib/intake/preview";
import { planRequisition } from "@/lib/orchestrator";
import { orgAccess } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import { outsideWorkspace } from "@/lib/workspace-refs";

const text = z.string().trim().max(200).nullish().transform(v => v || null);
const schema = z.object({ amount: z.number("Enter an amount").positive("Enter an amount above zero").max(1e11, "That amount is too large"), currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency is a three-letter code, like INR"), category: text, department: text, costCenter: text, supplierId: text, service: z.boolean().default(false) });

/** "What would happen if I asked for this": the real decision, without creating anything. */
export async function POST(req: NextRequest) {
  const a = await orgAccess({ roles: ["ADMIN", "PROCUREMENT"], module: "INTAKE_TO_PO" });
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: problem(parsed.error) }, { status: 422 });
  const { supplierId, ...d } = parsed.data, outside = await outsideWorkspace(a.org.id, { suppliers: [supplierId] });
  if (outside) return NextResponse.json({ error: outside }, { status: 422 });
  const [{ decision, warnings, watchers }, me, supplier] = await Promise.all([
    planRequisition({ organizationId: a.org.id, requestorId: a.profile.id, amount: d.amount, currency: d.currency, category: d.category ?? null, department: d.department ?? null, costCenter: d.costCenter ?? null, supplierIds: supplierId ? [supplierId] : [], unsourced: !supplierId, findSupplier: !supplierId, kinds: [d.service ? "SERVICES" : "GOODS"], services: d.service ? d.amount : 0 }),
    prisma.user.findUniqueOrThrow({ where: { id: a.profile.id }, select: { managerId: true, name: true } }),
    supplierId ? prisma.supplier.findFirst({ where: { id: supplierId, organizationId: a.org.id }, select: { name: true, status: true } }) : null,
  ]);
  // In the order it happens: quotes and the supplier first, then whoever approves it, then the order.
  const steps: Awaited<ReturnType<typeof approvalWords>> = [];
  if (!decision.blocked) {
    if (decision.requireSourcing) steps.push({ title: "Suppliers quote", detail: "Procurement picks the best offer" }, { title: "Onboarding, if they're new", detail: "Only if the supplier chosen isn't approved yet" });
    else if (supplier?.status === "PENDING_APPROVAL") steps.push({ title: `Finish onboarding ${supplier.name}`, detail: "They're approved as a supplier first" });
    steps.push(...(await approvalWords(a.org.id, approvalRows(decision.steps, await currentManager(me.managerId), a.profile.id), { id: a.profile.id, name: me.name })));
    if (decision.autoApproved) steps.push({ title: "Approved straight away" });
    if (decision.requireContract) steps.push({ title: "Contract is signed", detail: "The order waits for it" });
    steps.push(supplierId || decision.requireSourcing ? { title: "Order goes to the supplier" } : { title: "Procurement picks a supplier", detail: "Then they send the order" });
  }
  const told = watchers.length ? await prisma.user.findMany({ where: { organizationId: a.org.id, id: { in: watchers.map(w => w.userId) } }, select: { name: true }, orderBy: { name: "asc" } }) : [];
  return NextResponse.json({ blocked: decision.blocked, steps, flags: [...warnings, ...decision.flags.map(f => f.message)], notes: [...decision.notes, ...(told.length ? [`Kept informed: ${told.map(u => u.name).join(", ")}`] : [])] });
}
