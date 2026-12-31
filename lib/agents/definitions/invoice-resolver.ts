import { z } from "zod";
import { kindOf } from "@/lib/lines";
import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { publicBaseUrl } from "@/lib/contracts";
import { decideInvoice } from "@/lib/invoicing";
import type { MatchIssue } from "@/lib/invoice-match";
import { signLink } from "@/lib/signed-links";
import { defineTool, type AgentDef, type Planned } from "@/lib/agents/runtime";

/** What a supplier can put right by sending a corrected invoice. */
const THEIR_FIX = ["SUBTOTAL_MISMATCH", "TOTAL_MISMATCH", "LINE_MATH", "PRICE_HIGHER", "LINE_NOT_ON_PO", "CURRENCY_MISMATCH", "TAX_HIGHER"];
/** What clears by itself once someone records the delivery. */
const GOODS = ["NOT_RECEIVED", "OVER_INVOICED"];

export type Route = "person" | "goods" | "check_entry" | "return";
/** Pure. Who can clear this up? Anything that could be fraud, a duplicate or the wrong supplier goes to a person, never to the supplier. */
export function routeFor(issues: Pick<MatchIssue, "code" | "blocking">[], source: string): Route {
  const codes = issues.filter(i => i.blocking).map(i => i.code);
  if (codes.length === 0 || codes.some(c => !THEIR_FIX.includes(c) && !GOODS.includes(c))) return "person";
  // Prices first: chasing the delivery is no use if the bill is wrong anyway.
  if (codes.some(c => THEIR_FIX.includes(c))) return source === "SUPPLIER" ? "return" : "check_entry";
  return "goods";
}

const load = (organizationId: string, id: string) => prisma.invoice.findFirst({ where: { id, organizationId }, include: { supplier: { select: { name: true } }, createdBy: { select: { id: true, name: true } }, purchaseOrder: { select: { id: true, poNumber: true, createdById: true, lineItems: { select: { itemType: true } }, requisition: { select: { requestorId: true } } } } } });
type Loaded = NonNullable<Awaited<ReturnType<typeof load>>>;
const issuesOf = (i: { matchResult: unknown }) => ((i.matchResult as { issues?: MatchIssue[] } | null)?.issues ?? []).filter(x => x.blocking);
const routeNow = (i: Loaded | null): Route | null => (i?.status === "EXCEPTION" ? routeFor(issuesOf(i), i.source) : null);

const askColleague = defineTool({
  name: "ask_about_invoice",
  description: "Emails a colleague a question that would clear a held invoice: did the goods arrive, or was it typed in correctly.",
  risk: "write",
  input: z.object({ invoiceId: z.string().min(1), about: z.enum(["goods", "check_entry"]), personId: z.string().min(1), personName: z.string(), subject: z.string().min(3), body: z.string().min(20) }),
  async run(ctx, input) {
    const [inv, who] = await Promise.all([load(ctx.organizationId, input.invoiceId), prisma.user.findFirst({ where: { id: input.personId, organizationId: ctx.organizationId }, select: { id: true, name: true, email: true } })]);
    if (!inv || routeNow(inv) !== input.about) throw new Error("This invoice has moved on, so there's nothing to ask");
    if (!who) throw new Error("That person is no longer in this workspace");
    // The delivery link acts on the person's behalf, so it's made now, for them, and never kept with the proposal.
    const link = input.about === "goods" ? `Confirm it in one click, no sign-in needed:\n${publicBaseUrl()}/receive/${signLink("receive", { p: inv.purchaseOrder!.id, u: who.id }, 14)}\n\nIf something is missing or wrong, use the same link to say so.` : `Open the invoice:\n${publicBaseUrl()}/dashboard/invoices/${inv.id}`;
    const sent = await sendEmail({ to: who.email, subject: input.subject, text: `Hello ${who.name},\n\n${input.body}\n\n${link}` });
    if (sent.sent === false) throw new Error(`The email to ${who.name} didn't go out: ${sent.reason}`);
    return { asked: who.name };
  },
  stillNeeded: async (ctx, input) => routeNow(await load(ctx.organizationId, input.invoiceId)) === input.about,
});

const returnInvoice = defineTool({
  name: "return_invoice",
  description: "Rejects an invoice the supplier sent and asks them for a corrected one.",
  risk: "write", gate: "ask",
  input: z.object({ invoiceId: z.string().min(1), invoiceNumber: z.string(), supplierName: z.string(), reason: z.string().min(3).max(1500) }),
  async run(ctx, input) {
    if (!ctx.by) throw new Error("A person has to approve this");
    if (routeNow(await load(ctx.organizationId, input.invoiceId)) !== "return") throw new Error("This invoice has moved on, so it wasn't returned");
    const r = await decideInvoice({ organizationId: ctx.organizationId, actor: { ...ctx.by, role: "PROCUREMENT" }, invoiceId: input.invoiceId, action: "reject", reason: input.reason });
    if (r.status !== 200) throw new Error((r.json as { error?: string }).error ?? "The invoice couldn't be returned");
    return { returned: input.invoiceNumber };
  },
  stillNeeded: async (ctx, input) => routeNow(await load(ctx.organizationId, input.invoiceId)) === "return",
});

export const invoiceResolver: AgentDef = {
  key: "invoice-resolver",
  title: "Invoice Resolver",
  description: "When an invoice doesn't match, works out who can fix it. It asks the person who ordered whether the goods came, asks whoever typed it in to check it, or prepares to return it to the supplier with the reasons. Possible duplicates and wrong suppliers always come to you.",
  module: "INVOICING", stage: "invoice", starts: "When an invoice doesn't match, and every day",
  schedule: null, maxSteps: 1, instructions: "", kickoff: () => "",
  async backlog(organizationId) {
    const held = await prisma.invoice.findMany({ where: { organizationId, status: "EXCEPTION" }, select: { id: true, matchResult: true, source: true }, orderBy: { createdAt: "asc" }, take: 100 });
    // The way forward is part of the subject: once the price is put right, the missing delivery is a new question.
    return held.map(i => ({ invoiceId: i.id, route: routeFor(issuesOf(i), i.source) })).filter(i => i.route !== "person");
  },
  async plan(ctx, input) {
    const { untried } = await import("@/lib/agents/events");
    const ids = input?.invoiceId ? [String(input.invoiceId)] : (await untried(ctx.organizationId, invoiceResolver)).map(i => String(i.invoiceId));
    const actions: Planned[] = [], asked = await prisma.agentAction.findMany({ where: { organizationId: ctx.organizationId, agentKey: "invoice-resolver", status: { not: "FAILED" } }, select: { input: true }, orderBy: { createdAt: "desc" }, take: 500 });
    for (const id of ids) {
      const inv = await load(ctx.organizationId, id), route = routeNow(inv);
      if (!inv || !route || route === "person") continue;
      const tool = route === "return" ? "return_invoice" : "ask_about_invoice";
      if (asked.some(a => { const x = a.input as { invoiceId?: string; about?: string }; return x.invoiceId === id && (route === "return" ? !x.about : x.about === route); })) continue;
      const work = !!inv.purchaseOrder && kindOf(inv.purchaseOrder.lineItems) === "services";
      const wrong = issuesOf(inv).filter(i => route === "goods" || THEIR_FIX.includes(i.code)).map(i => i.message), list = wrong.map(m => `  • ${m}`).join("\n");
      if (route === "return") actions.push({ tool, why: `Invoice ${inv.invoiceNumber} from ${inv.supplier.name} doesn't agree with the order`, input: { invoiceId: id, invoiceNumber: inv.invoiceNumber, supplierName: inv.supplier.name, reason: wrong.join(" ").slice(0, 1500) } });
      else {
        const person = route === "check_entry" ? inv.createdBy : await prisma.user.findFirst({ where: { id: inv.purchaseOrder?.requisition?.requestorId ?? inv.purchaseOrder?.createdById ?? "", organizationId: ctx.organizationId }, select: { id: true, name: true } });
        if (!person || (route === "goods" && !inv.purchaseOrder)) continue;
        actions.push({
          tool, why: route === "goods" ? `Invoice ${inv.invoiceNumber} is waiting for the ${work ? "work" : "delivery"} on ${inv.purchaseOrder!.poNumber} to be recorded` : `Invoice ${inv.invoiceNumber} from ${inv.supplier.name} may have been typed in wrongly`,
          input: {
            invoiceId: id, about: route, personId: person.id, personName: person.name,
            subject: route === "goods" ? `${work ? `Is the work on ${inv.purchaseOrder!.poNumber} done?` : `Has ${inv.purchaseOrder!.poNumber} arrived?`} ${inv.supplier.name} has sent the bill` : `Please check invoice ${inv.invoiceNumber} from ${inv.supplier.name}`,
            body: route === "goods" ? `${inv.supplier.name} has sent invoice ${inv.invoiceNumber} for ${inv.purchaseOrder!.poNumber}. It can't be paid until ${work ? "someone confirms the work is done" : "the delivery is recorded"}:\n${list}` : `You entered invoice ${inv.invoiceNumber} from ${inv.supplier.name}, and it doesn't agree with the order:\n${list}\n\nPlease compare it with the original. If it was typed in wrongly, reject it and enter it again. If it's what the supplier sent, ask them for a corrected invoice.`,
          },
        });
      }
    }
    return { actions, summary: actions.length ? `${actions.map(a => a.why).join(". ")}.` : "Checked held invoices. Nothing new to ask about." };
  },
  tools: [askColleague, returnInvoice],
};
