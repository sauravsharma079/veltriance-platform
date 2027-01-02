import { after } from "next/server";
import { errorDetail } from "@/lib/errors";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";

// Once a supplier is in the ERP, the ERP hears about every change that matters to it: a site that's closed, an account that
// was replaced, a supplier who is blocked. An old account left there is one that somebody pays into. The first time is
// always someone's own decision. What was last sent is remembered as a fingerprint, so a change is never missed: whatever
// doesn't get through at once is found by the daily run.

/** Sends this supplier again if they're in the ERP and something it knows has changed, and to the other connected systems. Starts after the current response, and never delays or breaks what the person was doing. */
export function tellErp(supplierId: string): void {
  try { after(() => Promise.all([sendChanges(supplierId).catch(e => console.error("[erp] change not sent:", errorDetail(e))), sendToOthers(supplierId).catch(e => console.error("[connections] supplier not sent:", errorDetail(e)))])); }
  catch { /* not answering a request, e.g. in a script: the daily run picks it up */ }
}

/** The systems connected directly get every approved supplier, without anyone asking. */
async function sendToOthers(supplierId: string): Promise<void> {
  const { deliverAll } = await import("@/lib/integrations/deliver");
  const s = await prisma.supplier.findUnique({ where: { id: supplierId }, select: { organizationId: true } });
  if (s) await deliverAll(s.organizationId, "SUPPLIER", supplierId);
}

type Outcome = "same" | "sent" | "failed";
export async function sendChanges(supplierId: string): Promise<Outcome> {
  // Loaded late: sending needs the very modules that call this.
  const { connectedErp, fingerprint, syncSupplierAndLog, TO_SEND } = await import("@/lib/erp/sync");
  const s = await prisma.supplier.findUnique({ where: { id: supplierId }, include: { ...TO_SEND, organization: { select: { licensedModules: true, licenseExpiresAt: true } } } });
  // Back in review, they're left as they were until someone approves them again.
  if (!s?.erpSyncedAt || s.status === "PENDING_APPROVAL" || s.erpSent === fingerprint(s) || !hasModule(s.organization, "SUPPLIER_RISK")) return "same";
  const erp = await connectedErp(s.organizationId);
  return !erp ? "same" : (await syncSupplierAndLog(s.id, erp.id)).ok ? "sent" : "failed";
}

const PAGE = 200, AT_ONCE = 5, GIVE_UP = 3, TIME = 45_000;
/** The daily round: everyone whose copy in the ERP is out of date. An ERP that doesn't answer is left for tomorrow after a few tries. */
export async function keepErpCurrent(now = Date.now): Promise<{ sent: number; failed: number }> {
  const started = now(), out = { sent: 0, failed: 0 };
  const { connectedErp, fingerprint, TO_SEND } = await import("@/lib/erp/sync");
  const there = { erpSent: { not: null }, status: { not: "PENDING_APPROVAL" } } as const, orgs = await prisma.supplier.groupBy({ by: ["organizationId"], where: there });
  for (const { organizationId } of orgs) {
    if (!(await connectedErp(organizationId))) continue;
    const ids: string[] = [];
    for (let last: string | undefined; ;) {
      const page = await prisma.supplier.findMany({ where: { organizationId, ...there }, include: TO_SEND, orderBy: { id: "asc" }, take: PAGE, ...(last && { cursor: { id: last }, skip: 1 }) });
      ids.push(...page.filter(s => s.erpSent !== fingerprint(s)).map(s => s.id));
      if (page.length < PAGE) break;
      last = page[page.length - 1].id;
    }
    for (let i = 0, lost = 0; i < ids.length && lost < GIVE_UP && now() - started < TIME; i += AT_ONCE) {
      const done = await Promise.all(ids.slice(i, i + AT_ONCE).map(id => sendChanges(id).catch((): Outcome => "failed")));
      out.sent += done.filter(x => x === "sent").length; out.failed += done.filter(x => x === "failed").length;
      lost = done.includes("sent") ? 0 : lost + done.filter(x => x === "failed").length;
    }
  }
  return out;
}
