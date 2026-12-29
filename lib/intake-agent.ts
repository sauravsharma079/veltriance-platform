import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { hasModule } from "@/lib/licensing";
import { llmJson, llmConfigured } from "@/lib/agents/llm";
import { withNumber } from "@/lib/numbering";
import { parseRequiredDate } from "@/lib/date-phrase";
import { publicBaseUrl } from "@/lib/contracts";
import { signLink } from "@/lib/signed-links";

// A request typed in an email or a Slack message is understood, turned into a draft, and the requester gets one
// link to confirm it. The model only ever proposes: nothing enters approval until the requester confirms, and the
// confirmation link goes to the requester's own mailbox/Slack account, so a spoofed sender can't submit anything.

export const extractionSchema = z.object({
  title: z.string().trim().min(1).max(200),
  category: z.string().trim().nullable().optional(),
  currency: z.string().trim().length(3).nullable().optional(),
  supplierName: z.string().trim().nullable().optional(),
  requiredDate: z.string().trim().nullable().optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).default("MEDIUM"),
  businessJustification: z.string().trim().nullable().optional(),
  deliveryLocation: z.string().trim().nullable().optional(),
  lines: z.array(z.object({ description: z.string().trim().min(1).max(300), quantity: z.number().positive().nullable().optional(), unit: z.string().trim().nullable().optional(), unitPrice: z.number().min(0).nullable().optional() })).max(30).default([]),
});
export type Extraction = z.infer<typeof extractionSchema>;

const SYSTEM = (cats: string[]) => `You turn a colleague's message into a purchase request. Reply with ONLY a JSON object:
{"title": string, "category": string|null, "currency": string|null (ISO code, only if stated), "supplierName": string|null, "requiredDate": string|null (their own words, e.g. "next month"), "priority": "LOW"|"MEDIUM"|"HIGH"|"CRITICAL", "businessJustification": string|null, "deliveryLocation": string|null, "lines": [{"description": string, "quantity": number|null, "unit": string|null, "unitPrice": number|null}]}
Rules: never invent a price, quantity or supplier — use null when not stated. unitPrice is per single unit; if only a total is given for N units, divide. ${cats.length ? `category must be exactly one of: ${cats.join(", ")} — or null if none fits.` : "category is a short general label."} Ignore email signatures, quoted replies and disclaimers.`;

export type Problem = string;

/** What still stops this from being a complete request. Pure. */
export function missingFrom(x: Extraction, categories: string[]): { category: string | null; problems: Problem[] } {
  const problems: Problem[] = [];
  let category: string | null = null;
  if (categories.length) category = categories.find(c => c.toLowerCase() === (x.category ?? "").toLowerCase()) ?? null;
  else category = x.category || "General";
  if (!category) problems.push(`which category this belongs to (${categories.slice(0, 8).join(", ")}${categories.length > 8 ? ", …" : ""})`);
  if (x.lines.length === 0) problems.push("what you need and how many");
  x.lines.forEach((l, i) => {
    const n = x.lines.length > 1 ? ` for "${l.description}"` : "";
    if (!l.quantity) problems.push(`the quantity${n}`);
    if (l.unitPrice == null || l.unitPrice <= 0) problems.push(`an estimated price per unit${n} (a rough figure is fine)`);
  });
  return { category, problems: [...new Set(problems)] };
}

export type IntakeReply = { text: string; link?: string; requisitionNumber?: string };

/**
 * Handles one inbound message from a known person. Returns the text to send back, or null to stay silent
 * (unknown sender, module not licensed) so the channel can't be used to probe who has an account.
 */
export async function handleIntakeMessage(opts: { channel: "email" | "slack"; senderEmail: string; text: string; subject?: string; origin?: string }): Promise<IntakeReply | null> {
  const email = opts.senderEmail.trim().toLowerCase();
  const user = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" }, AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] }, include: { organization: true } });
  if (!user || !hasModule(user.organization, "INTAKE_TO_PO")) return null;
  const body = [opts.subject, opts.text].filter(Boolean).join("\n\n").trim().slice(0, 6000);
  if (body.length < 8) return { text: "I couldn't find a request in that. Tell me what you need, how many, and roughly what it costs — for example: \"10 laptops, about 60,000 each, for the design team\"." };
  if (!llmConfigured()) return { text: "I can't read requests automatically right now. Please raise it in the app instead." };

  const orgId = user.organizationId;
  const categories = (await prisma.lookup.findMany({ where: { organizationId: orgId, type: "CATEGORY", active: true }, select: { label: true }, orderBy: { sortOrder: "asc" } })).map(l => l.label);
  let x: Extraction;
  try { x = await llmJson({ system: SYSTEM(categories), messages: [{ role: "user", content: body }], schema: extractionSchema, maxTokens: 900 }); }
  catch (e) { console.error("[intake-agent]", e instanceof Error ? e.message : e); return { text: "I couldn't work that out just now. Please try again in a few minutes, or raise it in the app." }; }

  const { category, problems } = missingFrom(x, categories);
  if (problems.length) return { text: `I understood "${x.title}" but I still need ${problems.join("; ")}.\n\nReply with those details and I'll set it up.` };

  // A retried webhook or an impatient double-send must not create two drafts.
  const dupe = await prisma.requisition.findFirst({ where: { organizationId: orgId, requestorId: user.id, title: x.title, status: "DRAFT", createdAt: { gte: new Date(Date.now() - 10 * 60_000) } }, select: { id: true, requisitionNumber: true } });
  let reqId = dupe?.id, number = dupe?.requisitionNumber;
  const currency = (x.currency ?? "INR").toUpperCase();
  const lines = x.lines.map(l => ({ ...l, quantity: l.quantity!, unitPrice: l.unitPrice!, lineTotal: Math.round(l.quantity! * l.unitPrice! * 100) / 100 }));
  const total = Math.round(lines.reduce((s, l) => s + l.lineTotal * 100, 0)) / 100;
  if (!reqId) {
    const supplier = x.supplierName ? await prisma.supplier.findFirst({ where: { organizationId: orgId, status: "ACTIVE", name: { equals: x.supplierName, mode: "insensitive" } }, select: { id: true } }) : null;
    const created = await withNumber("REQUEST", orgId, requisitionNumber => prisma.requisition.create({
      data: {
        organizationId: orgId, requisitionNumber, title: x.title, description: `Received by ${opts.channel}.`, category, priority: x.priority, status: "DRAFT", intakeSource: "CHATBOT",
        requestorId: user.id, department: user.department, businessUnit: user.businessUnit, costCenter: user.costCenter, currency, totalAmount: total, taxAmount: 0,
        deliveryLocation: x.deliveryLocation, requiredDate: parseRequiredDate(x.requiredDate ?? undefined), businessJustification: x.businessJustification,
        lineItems: { create: lines.map(l => ({ description: l.description, unit: l.unit || undefined, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal, taxRate: 0, taxAmount: 0, supplierId: supplier?.id })) },
      },
    }));
    reqId = created.id; number = created.requisitionNumber;
    await logAudit({ organizationId: orgId, userId: user.id, userName: user.name, action: "CREATED", entity: "REQUISITION", entityId: created.id, entityLabel: number, details: { channel: opts.channel, total } });
  }
  const link = `${publicBaseUrl(opts.origin)}/intake-confirm/${signLink("intake-confirm", { r: reqId, u: user.id }, 3)}`;
  const list = lines.map(l => `  • ${l.quantity}${l.unit ? ` ${l.unit}` : ""} × ${l.description} @ ${currency} ${l.unitPrice.toLocaleString()}`).join("\n");
  return { requisitionNumber: number, link, text: `Got it — I've prepared ${number}: ${x.title}\n${list}\nTotal ${currency} ${total.toLocaleString()} · ${category}\n\nNothing is sent for approval until you confirm:\n${link}\n\nIt's also saved as a draft in the app if you want to change anything.` };
}
