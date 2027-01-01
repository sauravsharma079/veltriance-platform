import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { supplierSideProblem } from "@/lib/contract-invites";
import { publicBaseUrl } from "@/lib/contracts";
import { signLink, verifyLink } from "@/lib/signed-links";

// Supplier portal sign-in is passwordless: a link emailed to a contact address on file proves control of the
// mailbox and starts a session cookie. Everything a signed-in supplier sees is scoped to ONE supplier record,
// which belongs to exactly one buyer organisation, so one buyer's data can never reach another's suppliers.
export const SESSION_COOKIE = "vt_supplier";
const SESSION_DAYS = 7;

export function sessionCookie(supplierId: string, email: string) {
  return { name: SESSION_COOKIE, value: signLink("supplier-session", { s: supplierId, m: email }, SESSION_DAYS), options: { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: SESSION_DAYS * 86_400 } };
}

/** The supplier, if it's active and this address is still one of its contacts: removing someone ends their access. Never for
 *  someone in the buyer's own workspace, however their address got there: they could act for both sides. */
export async function supplierForContact(supplierId: string, email: string) {
  const is = { equals: email, mode: "insensitive" as const };
  const supplier = await prisma.supplier.findFirst({
    where: { id: supplierId, status: "ACTIVE", OR: reachedAt(is) },
    select: { id: true, name: true, organizationId: true, organization: { select: { id: true, name: true } }, contactEmail: true, contacts: { where: { email: is }, select: { id: true } }, sites: { where: { contactEmail: is }, select: { id: true, name: true } } },
  });
  if (!supplier || (await supplierSideProblem(supplier.organizationId, [email]))) return null;
  const { contactEmail, contacts, sites, ...s } = supplier;
  // Someone known only as the contact of one site sees that site's orders. A contact of the supplier itself sees them all.
  return { ...s, sites: contactEmail?.toLowerCase() === email.toLowerCase() || contacts.length ? null : sites };
}
const reachedAt = (is: { equals: string; mode: "insensitive" }) => [{ contactEmail: is }, { contacts: { some: { email: is } } }, { sites: { some: { contactEmail: is } } }];

export type SupplierSession = { supplier: { id: string; name: string; organizationId: string }; organization: { id: string; name: string }; email: string; /** The only sites they may see, or null for everything. */ sites: { id: string; name: string }[] | null };

/** The orders this person may see and act on. Every query in the portal starts from here. */
export const ordersFor = (s: SupplierSession) => ({ supplierId: s.supplier.id, organizationId: s.supplier.organizationId, ...(s.sites && { siteId: { in: s.sites.map(x => x.id) } }) });
/** Their invoices: the ones against those orders. */
export const invoicesFor = (s: SupplierSession) => ({ supplierId: s.supplier.id, organizationId: s.supplier.organizationId, ...(s.sites && { purchaseOrder: { siteId: { in: s.sites.map(x => x.id) } } }) });

/** The signed-in supplier, or null. Re-checks the supplier is still active, so blocking a vendor cuts access at once. */
export async function getSupplierSession(): Promise<SupplierSession | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const c = verifyLink<{ s: string; m: string }>(token, "supplier-session");
  if (!c) return null;
  const supplier = await supplierForContact(c.s, c.m);
  if (!supplier) return null;
  return { supplier: { id: supplier.id, name: supplier.name, organizationId: supplier.organizationId }, organization: supplier.organization, email: c.m, sites: supplier.sites };
}

export async function requireSupplier(): Promise<{ s: SupplierSession } | { error: NextResponse }> {
  const s = await getSupplierSession();
  return s ? { s } : { error: NextResponse.json({ error: "Please sign in again" }, { status: 401 }) };
}

/** Emails a sign-in link for every active supplier record this address is a contact on. Silent when there's none. */
export async function sendLoginLinks(rawEmail: string, origin?: string): Promise<number> {
  const email = rawEmail.trim().toLowerCase();
  const found = await prisma.supplier.findMany({
    where: { status: "ACTIVE", OR: reachedAt({ equals: email, mode: "insensitive" }) },
    select: { id: true, name: true, organizationId: true, organization: { select: { name: true } } }, take: 5,
  });
  const colleague = await Promise.all(found.map(m => supplierSideProblem(m.organizationId, [email])));
  const matches = found.filter((_, i) => !colleague[i]);
  if (matches.length === 0) return 0;
  const base = publicBaseUrl(origin);
  const lines = matches.map(m => `  • ${m.name} — ${m.organization.name}\n    ${base}/supplier/enter?t=${encodeURIComponent(signLink("supplier-login", { s: m.id, m: email }, 1))}`).join("\n");
  await sendEmail({ to: email, subject: "Your supplier portal sign-in link", text: `Hello,\n\nUse the link below to sign in to the supplier portal and see your purchase orders and invoices:\n\n${lines}\n\nThe link works for 24 hours. If you didn't ask for it, you can ignore this email — nobody can sign in without it.` });
  return matches.length;
}

export function verifyLoginToken(token: string) {
  return verifyLink<{ s: string; m: string }>(token, "supplier-login");
}
