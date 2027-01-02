import type { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { errorDetail } from "@/lib/errors";
import { hasModule } from "@/lib/licensing";
import { llmJson, llmConfigured } from "@/lib/agents/llm";
import { withNumber } from "@/lib/numbering";
import { isPast, parsePeriod, parseRequiredDate } from "@/lib/date-phrase";
import { endFrom, howMuch, inOrder, periodOf } from "@/lib/lines";
import { publicBaseUrl } from "@/lib/contracts";
import { signLink } from "@/lib/signed-links";
import { carry } from "@/lib/inbound-verify";
import { heardSchema, readingRules, workspaceCurrency } from "@/lib/intake/assist";
import { emailIn, nameOnly, namesEvent, oneCurrency, pricedAs, type Facts } from "@/lib/intake/draft";
import { FIND_SUPPLIER, NEW_SUPPLIER, unanswered, type Answers, type Question } from "@/lib/intake/answers";
import { questionsFor } from "@/lib/intake/questions";
import { findSupplier, newSupplierProblem } from "@/lib/intake/supplier";

// A request typed in an email or a Slack message is understood, turned into a draft, and the requester gets one
// link to confirm it. The model only ever proposes: nothing enters approval until the requester confirms, and the
// confirmation link goes to the requester's own mailbox/Slack account, so a spoofed sender can't submit anything.

export const extractionSchema = heardSchema;
export type Extraction = z.infer<typeof extractionSchema>;

/** What still stops this from being a complete request. `asked` means we've already asked once, so a price they don't know no longer holds it up. Pure. */
export function missingFrom(x: Extraction, categories: string[], questions: Question[] = [], asked = false): { category: string | null; problems: string[] } {
  const problems: string[] = [];
  let category: string | null = null;
  if (categories.length) category = categories.find(c => c.toLowerCase() === (x.category ?? "").toLowerCase()) ?? null;
  else category = x.category || "General";
  if (!category) problems.push(`which category this belongs to (${categories.slice(0, 8).join(", ")}${categories.length > 8 ? ", …" : ""})`);
  if (x.lines.length === 0) problems.push("what you need and how many");
  x.lines.forEach(l => {
    const n = x.lines.length > 1 ? ` for "${l.description}"` : "";
    if (!l.fixed && !((l.quantity ?? 0) > 0)) problems.push(`the quantity${n}`);
    if (!asked && l.service && !l.scope?.trim() && !x.supplierName && !l.supplierName) problems.push(`what the work includes${n}, because suppliers will quote on it`);
    if (!asked && !((l.unitPrice ?? 0) > 0)) problems.push(l.fixed ? `the price${n}` : `an estimated price per unit${n} (a rough figure is fine)`);
  });
  for (const q of unanswered(questions, x.answers as Answers)) problems.push(`${q.name}${q.options.length ? ` (${q.options.slice(0, 8).join(", ")})` : ""}`);
  return { category, problems: [...new Set(problems)] };
}

export type IntakeReply = { text: string; link?: string; requisitionNumber?: string };

/**
 * Handles one inbound message from a known person. Returns the text to send back, or null to stay silent
 * (unknown sender, module not licensed) so the channel can't be used to probe who has an account.
 */
export async function handleIntakeMessage(opts: { channel: "email" | "slack"; senderEmail: string; text: string; subject?: string; origin?: string; /** What they wrote before we asked for more. */ earlier?: string | null }): Promise<IntakeReply | null> {
  const email = opts.senderEmail.trim().toLowerCase();
  const user = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" }, AND: [{ authId: { not: null } }, { NOT: { authId: { startsWith: "pending_" } } }] }, include: { organization: true } });
  if (!user || !hasModule(user.organization, "INTAKE_TO_PO")) return null;
  const now = opts.text.trim().slice(0, 6000), body = opts.earlier ? `${opts.earlier}\n\nAdded later: ${now}` : [opts.subject, now].filter(Boolean).join("\n\n").trim();
  if (body.length < 8) return { text: "I couldn't find a request in that. Tell me what you need, how many, and roughly what it costs. For example: \"10 laptops, about 60,000 each, for the design team\"." };
  if (!llmConfigured()) return { text: "I can't read requests automatically right now. Please raise it in the app instead." };

  const orgId = user.organizationId;
  const [lookups, all] = await Promise.all([
    prisma.lookup.findMany({ where: { organizationId: orgId, active: true, type: { in: ["CATEGORY", "DELIVERY_ADDRESS", "COST_CENTER"] } }, select: { type: true, label: true }, orderBy: { sortOrder: "asc" } }),
    prisma.customField.findMany({ where: { organizationId: orgId, entity: "REQUISITION", active: true, required: true }, select: { fieldKey: true, name: true, fieldType: true, required: true, options: true, helpText: true }, take: 30 }),
  ]);
  const list = (t: string) => lookups.filter(l => l.type === t).map(l => l.label), categories = list("CATEGORY"), costCenters = list("COST_CENTER");
  const facts: Facts = { categories, addresses: list("DELIVERY_ADDRESS"), costCenters, questions: all, catalog: {}, suppliers: [] };
  let x: Extraction;
  try { x = await llmJson({ system: `You turn a colleague's message into a purchase request. ${readingRules(facts)}\n- "understood" is false if there is no request in it.`, messages: [{ role: "user", content: body }], schema: extractionSchema, maxTokens: 1500 }); }
  catch (e) { console.error("[intake-agent]", errorDetail(e)); return { text: "I couldn't work that out just now. Please try again in a few minutes, or raise it in the app." }; }

  // The same reading of prices as in the assistant.
  x.lines = x.lines.map(l => ({ ...l, description: nameOnly(l), ...pricedAs(l, body) }));
  const guess = categories.find(c => c.toLowerCase() === (x.category ?? "").toLowerCase()) ?? null, questions = await questionsFor(orgId, guess);
  if (x.requiredDate && namesEvent(x.requiredDate, body)) x.requiredDate = null;
  const { category, problems } = missingFrom(x, categories, questions, !!opts.earlier);
  const { currency, other } = oneCurrency(x.lines, x.currency, await workspaceCurrency(orgId));
  if (other.length) problems.push(`the price of ${other.map(i => `"${x.lines[i].description}"`).join(" and ")} in ${currency}, because a request can only have one currency`);
  // Their supplier: on file, one of several, not allowed, or new.
  const email2 = x.supplierEmail && body.toLowerCase().includes(x.supplierEmail.toLowerCase()) ? emailIn(x.supplierEmail) : null;
  const who = x.supplierName ? await findSupplier(orgId, x.supplierName, email2) : null, wrong = who?.kind === "new" ? await newSupplierProblem(orgId, email2) : null;
  if (who?.kind === "choose" && !opts.earlier) problems.push(`which supplier you mean by "${x.supplierName}" (${who.suppliers.map(s => s.name).join(", ")})`);
  if (who?.kind === "refused") problems.push(`a different supplier, because nothing can be bought from ${who.supplier.name}`);
  if (wrong) problems.push("the supplier's own email address, because the one you gave belongs to a colleague");
  const when = parseRequiredDate(x.requiredDate);
  if (x.requiredDate && when && isPast(when)) problems.push(`a later date, because ${x.requiredDate} has passed`);
  // When each service runs, and who an item comes from when that's not who the rest come from.
  const lost: string[] = [];
  const own = await Promise.all(x.lines.map(async l => {
    const p = l.service ? parsePeriod([l.startDate, l.endDate && !parsePeriod(l.endDate).span ? `to ${l.endDate}` : l.endDate].filter(Boolean).join(" ")) : null;
    const start = p?.start && !isPast(p.start) ? p.start : null, end = p?.end && !isPast(p.end) ? p.end : endFrom(start, l.quantity, l.fixed ? null : l.unit);
    const from = l.supplierName && l.supplierName.toLowerCase() !== x.supplierName?.toLowerCase() ? await findSupplier(orgId, l.supplierName, null) : null;
    if (from && from.kind !== "match") lost.push(`${l.supplierName}, for "${l.description}"`);
    return { startDate: start, endDate: end && (!start || end >= start) ? end : null, scope: l.service ? l.scope : null, supplierId: from?.kind === "match" ? from.supplier.id : null, elsewhere: !!from };
  }));
  // Only one new supplier can be set up from a message. Two would leave an item with the wrong one.
  if (lost.length && (who?.kind === "new" || who?.kind === "choose")) problems.push(`one supplier for all of it, because I can't set up two new ones from a message. You can choose one for each item in the app`);
  const title = x.title || x.lines[0]?.description || opts.subject || "Your request";
  if (problems.length) {
    const said = `I understood "${title}" but I still need ${problems.join("; ")}.`;
    return { text: opts.channel === "email" ? `${said}\n\nReply to this email with just that, and keep the part below so I can put it together.\n\n${carry(body)}` : `${said}\n\nSend the whole request again with that added.` };
  }

  // A retried webhook or an impatient double-send must not create two drafts.
  const dupe = await prisma.requisition.findFirst({ where: { organizationId: orgId, requestorId: user.id, title, status: "DRAFT", createdAt: { gte: new Date(Date.now() - 10 * 60_000) } }, select: { id: true, requisitionNumber: true } });
  const nobody = x.lines.some((_, i) => !own[i].supplierId && !(who?.kind === "match" && !own[i].elsewhere));
  let reqId = dupe?.id, number = dupe?.requisitionNumber;
  const lines = x.lines.map(l => { const quantity = l.fixed ? 1 : l.quantity!, unitPrice = Math.max(0, l.unitPrice ?? 0); return { ...l, quantity, unitPrice, lineTotal: Math.round(quantity * unitPrice * 100) / 100 }; });
  const total = Math.round(lines.reduce((s, l) => s + l.lineTotal * 100, 0)) / 100;
  if (!reqId) {
    // A supplier nobody knows is kept on the draft, and only goes on file once the requester has confirmed.
    const added = who?.kind === "new" || who?.kind === "choose" ? { name: x.supplierName!.slice(0, 200), email: email2 } : null;
    const answers = Object.fromEntries(Object.entries(x.answers).filter(([k, v]) => questions.some(q => q.fieldKey === k) && ["string", "number", "boolean"].includes(typeof v)));
    const centre = costCenters.find(c => c.toLowerCase() === (x.costCenter ?? "").toLowerCase());
    const created = await withNumber("REQUEST", orgId, requisitionNumber => prisma.requisition.create({
      data: {
        organizationId: orgId, requisitionNumber, title, category, priority: x.priority ?? "MEDIUM", status: "DRAFT", intakeSource: "CHATBOT",
        requestorId: user.id, department: user.department, businessUnit: user.businessUnit, costCenter: centre, currency, totalAmount: total, taxAmount: 0,
        deliveryLocation: x.deliveryLocation, requiredDate: when, businessJustification: x.reason,
        customFieldAnswers: { ...answers, ...(added ? { [NEW_SUPPLIER]: added } : nobody && { [FIND_SUPPLIER]: true }) } as Prisma.InputJsonValue,
        lineItems: { create: inOrder(lines).map((l, i) => ({ createdAt: l.createdAt, startDate: own[i].startDate, endDate: own[i].endDate, scope: own[i].scope, description: l.description, unit: l.unit || undefined, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal, taxRate: 0, taxAmount: 0, itemType: l.service ? "SERVICES" as const : "GOODS" as const, pricingType: l.fixed ? "AMOUNT" as const : "QUANTITY" as const, supplierId: own[i].supplierId ?? (who?.kind === "match" && !own[i].elsewhere ? who.supplier.id : undefined) })) },
      },
    }));
    reqId = created.id; number = created.requisitionNumber;
    await logAudit({ organizationId: orgId, userId: user.id, userName: user.name, action: "CREATED", entity: "REQUISITION", entityId: created.id, entityLabel: number, details: { channel: opts.channel, total } });
  }
  const link = `${publicBaseUrl(opts.origin)}/intake-confirm/${signLink("intake-confirm", { r: reqId, u: user.id }, 3)}`;
  const items = lines.map((l, i) => `  • ${l.fixed ? `${l.description}, fixed price` : `${howMuch({ ...l, pricingType: null })} × ${l.description}`}${periodOf(own[i]) ? `, ${periodOf(own[i])!.replace(/^(From|Until)/, w => w.toLowerCase())}` : ""}${l.unitPrice ? ` @ ${currency} ${l.unitPrice.toLocaleString("en-IN")}` : ", price to be confirmed"}`).join("\n");
  const from = who?.kind === "match" ? `Supplier: ${who.supplier.name}${who.supplier.status === "PENDING_APPROVAL" ? " (still being set up)" : ""}\n` : x.supplierName ? `Supplier: ${x.supplierName}. They're new, so setting them up starts when you confirm.\n` : "Supplier: none named, so Procurement finds one once you confirm. To choose one yourself, open the draft in the app.\n";
  const unknown = lost.length ? `I couldn't match ${lost.join(" or ")} to a supplier on file, so open the draft in the app to choose who that comes from.\n` : "";
  return { requisitionNumber: number, link, text: `I've prepared ${number}: ${title}\n${items}\nTotal ${currency} ${total.toLocaleString("en-IN")}, ${category}\n${from}${unknown}\nNothing is sent for approval until you confirm:\n${link}\n\nIt's also saved as a draft in the app, where you can change it first.` };
}
