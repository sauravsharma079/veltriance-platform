import { prisma } from "@/lib/prisma";
import { supplierSideProblem } from "@/lib/contract-invites";
import { matchSuppliers } from "@/lib/intake/supplier-match";

export type OnFile = { id: string; name: string; status: "ACTIVE" | "PENDING_APPROVAL" | "BLOCKED" | "INACTIVE"; contactEmail: string | null; preferred: boolean; category: string | null };
export type Found =
  | { kind: "match"; supplier: OnFile }          // that's them, and they can be used (perhaps after onboarding)
  | { kind: "refused"; supplier: OnFile }        // that's them, but nothing may be bought from them
  | { kind: "choose"; suppliers: OnFile[] }      // could be one of these
  | { kind: "new" };

const usable = (s: OnFile) => s.status === "ACTIVE" || s.status === "PENDING_APPROVAL";

/** Who someone means by a supplier's name (or email address). Never quietly drops a name it doesn't know. */
export async function findSupplier(organizationId: string, name: string, email?: string | null): Promise<Found> {
  const all: OnFile[] = await prisma.supplier.findMany({ where: { organizationId }, select: { id: true, name: true, status: true, contactEmail: true, preferred: true, category: true }, orderBy: [{ preferred: "desc" }, { name: "asc" }], take: 5000 });
  const mail = email?.trim().toLowerCase();
  const byMail = mail ? all.filter(s => s.contactEmail?.toLowerCase() === mail) : [];
  const { exact, close } = matchSuppliers(name, all);
  const same = [...new Set([...exact, ...byMail])], live = same.filter(usable);
  if (live.length === 1) return { kind: "match", supplier: live[0] };
  if (live.length > 1) return { kind: "choose", suppliers: live.slice(0, 5) };
  if (same.length) return { kind: "refused", supplier: same[0] };
  const near = close.filter(usable);
  return near.length ? { kind: "choose", suppliers: near } : { kind: "new" };
}

export const refusal = (s: { name: string; status: string }) => `${s.name} is ${s.status === "BLOCKED" ? "blocked" : "no longer used"}, so nothing can be bought from them. Choose another supplier.`;

/** Whether an address may be used for a new supplier. Returns what's wrong with it, or null. */
export const newSupplierProblem = (organizationId: string, email: string | null | undefined) => (email ? supplierSideProblem(organizationId, [email]) : Promise.resolve(null));
