import { Prisma, type SupplierUpload } from "@prisma/client";
import { z } from "zod";
import { logAudit } from "@/lib/audit";
import { publicBaseUrl } from "@/lib/contracts";
import { sendEmail } from "@/lib/email";
import { problem } from "@/lib/errors";
import { workspaceCurrency } from "@/lib/intake/assist";
import { nameKey } from "@/lib/intake/supplier-match";
import { nextNumber, numberTaken } from "@/lib/numbering";
import { SUPPORTED_COUNTRIES } from "@/lib/onboarding-requirements";
import { prisma } from "@/lib/prisma";
import { otherApprovers } from "@/lib/supplier-approval";
import { editSchema } from "@/lib/supplier-change";

// A list of suppliers from a spreadsheet. It's checked, then waits as a list: no supplier exists until a second person approves it.

export const MAX_ROWS = 2000;
const COLUMNS = { name: "name", code: "code", taxId: "taxId", category: "category", contactEmail: "contactEmail", contactName: "contactName", contactPhone: "contactPhone", website: "website", addressLine1: "addressLine1", city: "city", state: "state", postalCode: "postalCode", country: "country", tier: "tier", groupName: "groupName", costCenter: "costCenter", tags: "tags", paymentTerms: "paymentTerms", currency: "currency" } as const;
type Column = keyof typeof COLUMNS;
export const TEMPLATE = Object.keys(COLUMNS);
const key = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");
/** However the heading is written: "Contact Email", "contact_email" or just "email". */
const HEADINGS: Record<string, Column> = {
  ...Object.fromEntries(Object.keys(COLUMNS).map(c => [key(c), c as Column])),
  suppliername: "name", companyname: "name", company: "name", supplier: "name", vendor: "name", vendorname: "name", suppliercode: "code", vendorcode: "code", taxnumber: "taxId", gstin: "taxId", vatnumber: "taxId",
  email: "contactEmail", contact: "contactName", phone: "contactPhone", address: "addressLine1", postcode: "postalCode", zip: "postalCode", pincode: "postalCode", terms: "paymentTerms", group: "groupName", suppliergroup: "groupName", parentcompany: "groupName", costcentre: "costCenter", tag: "tags",
};
const COUNTRY: Record<string, string> = { uk: "United Kingdom", greatbritain: "United Kingdom", england: "United Kingdom", us: "United States", usa: "United States", unitedstatesofamerica: "United States", deutschland: "Germany", bharat: "India", ...Object.fromEntries(SUPPORTED_COUNTRIES.map(c => [key(c), c])) };

const rowSchema = editSchema.pick({ code: true, taxId: true, category: true, contactEmail: true, contactName: true, contactPhone: true, website: true, addressLine1: true, city: true, state: true, postalCode: true, country: true, tier: true, groupName: true, costCenter: true, tags: true, paymentTerms: true, currency: true })
  .extend({ name: z.string({ error: "There's no name" }).trim().min(1, "There's no name").max(200) });
export type SupplierRow = z.infer<typeof rowSchema> & { line: number };
export type Checked = { line: number; name: string; result: "new" | "duplicate" | "mistake"; why?: string; row?: SupplierRow };
type OnFile = { name: string; code: string | null; taxId: string | null; contactEmail: string | null };

const BANKISH = /bank|iban|ifsc|swift|routing|account(number|no)|sortcode/;
/** Which headings we use, which we don't, and whether they include bank details, which never come in this way. */
export function readHeadings(headers: string[]) {
  const ignored = headers.filter(h => !HEADINGS[key(h)]);
  return { hasName: headers.some(h => HEADINGS[key(h)] === "name"), ignored, bank: ignored.some(h => BANKISH.test(key(h))) };
}

/** Pure: sorts the rows into new ones, ones we have and ones with a mistake. `members` are colleagues' addresses, which can't be a supplier's. */
export function checkRows(input: { line: number; cells: Record<string, unknown> }[], onFile: OnFile[], members: string[]): Checked[] {
  const low = (x?: string | null) => x?.trim().toLowerCase() || null, tax = (x?: string | null) => x?.replace(/[\s-]/g, "").toLowerCase() || null, squash = (n: string) => nameKey(n).replace(/ /g, "");
  const seen = { name: new Map<string, string>(), code: new Map<string, string>(), tax: new Map<string, string>(), email: new Map<string, string>() }, own = new Set(members.map(m => m.toLowerCase()));
  const note = (s: OnFile, as: string) => { for (const [m, k] of [[seen.name, squash(s.name)], [seen.code, low(s.code)], [seen.tax, tax(s.taxId)], [seen.email, low(s.contactEmail)]] as const) if (k && !m.has(k)) m.set(k, as); };
  for (const s of onFile) note(s, `${s.name}${s.code ? ` (${s.code})` : ""}, who is on file`);
  return input.map(({ line, cells }) => {
    const raw: Record<string, string> = {};
    for (const [h, v] of Object.entries(cells)) { const c = HEADINGS[key(h)]; if (c && v != null && String(v).trim() && !raw[c]) raw[c] = String(v).trim(); }
    if (raw.country) raw.country = COUNTRY[key(raw.country)] ?? raw.country;
    const name = (raw.name ?? "").slice(0, 200), p = rowSchema.safeParse(raw);
    if (p.success === false) return { line, name, result: "mistake" as const, why: problem(p.error) };
    const d = p.data;
    if (d.contactEmail && own.has(d.contactEmail)) return { line, name, result: "mistake" as const, why: `${d.contactEmail} belongs to someone in your own workspace` };
    const hit = ([["name", seen.name.get(squash(d.name))], ["tax ID", seen.tax.get(tax(d.taxId) ?? "")], ["email", seen.email.get(low(d.contactEmail) ?? "")], ["code", seen.code.get(low(d.code) ?? "")]] as const).find(([, s]) => s);
    if (hit) return { line, name, result: "duplicate" as const, why: `Same ${hit[0]} as ${hit[1]}` };
    note({ name: d.name, code: d.code ?? null, taxId: d.taxId ?? null, contactEmail: d.contactEmail ?? null }, `${d.name} in row ${line}`);
    return { line, name, result: "new" as const, row: { ...d, line } };
  });
}

type Db = Prisma.TransactionClient | typeof prisma;
export async function checkAgainstFile(organizationId: string, rows: { line: number; cells: Record<string, unknown> }[], db: Db = prisma): Promise<Checked[]> {
  const [onFile, members] = await Promise.all([db.supplier.findMany({ where: { organizationId }, select: { name: true, code: true, taxId: true, contactEmail: true } }), db.user.findMany({ where: { organizationId }, select: { email: true } })]);
  return checkRows(rows, onFile, members.map(m => m.email));
}
const again = (rows: SupplierRow[]) => rows.map(({ line, ...cells }) => ({ line, cells: cells as Record<string, unknown> }));
export const rowsOf = (u: Pick<SupplierUpload, "rows">) => u.rows as unknown as SupplierRow[];
/** The waiting list as it stands now: someone may have added one of them since. */
export const recheck = (u: Pick<SupplierUpload, "rows" | "organizationId">) => checkAgainstFile(u.organizationId, again(rowsOf(u)));

type Defaults = { currency: string; first: number };
/** Saves the checked rows, all or nothing. Runs inside a transaction that has taken the workspace's turn. */
async function addAll(tx: Prisma.TransactionClient, organizationId: string, { currency, first }: Defaults, rows: SupplierRow[], more: Omit<Prisma.SupplierCreateManyInput, "organizationId" | "name">) {
  // Our own codes start after the highest one, whether that's on file or in the list.
  let next = Math.max(first, ...rows.map(r => Number(r.code?.match(/^SUP-(\d{1,9})$/)?.[1] ?? 0) + 1));
  await tx.supplier.createMany({ data: rows.map(({ line: _line, ...r }) => ({ ...r, ...more, organizationId, code: r.code ?? `SUP-${String(next++).padStart(3, "0")}`, currency: r.currency ?? currency })) });
}
/** One list at a time for each workspace, so two that share a supplier can't both add it. */
const takeTurn = (tx: Prisma.TransactionClient, organizationId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`supplier-upload:${organizationId}`}))`;

/** `run` gets the workspace's currency and next code, looked up beforehand so the transaction never waits for a second connection. */
async function saving<T>(organizationId: string, run: (d: Defaults) => Promise<T>): Promise<T> {
  const currency = await workspaceCurrency(organizationId);
  for (let attempt = 0; ; attempt++) try { return await run({ currency, first: Number((await nextNumber("SUPPLIER", organizationId)).replace(/\D/g, "")) }); } catch (e) { if (attempt >= 4 || !numberTaken("SUPPLIER", e)) throw e; }
}

/** From another system. They start in onboarding, so each is approved on its own. */
export const addFromApi = (organizationId: string, rows: { line: number; cells: Record<string, unknown> }[]) => saving(organizationId, d => prisma.$transaction(async tx => {
  await takeTurn(tx, organizationId);
  const checked = await checkAgainstFile(organizationId, rows, tx);
  await addAll(tx, organizationId, d, checked.flatMap(c => c.row ?? []), { status: "PENDING_APPROVAL", onboardingStage: "REGISTRATION" });
  return checked;
}, { timeout: 30_000 }));

type Actor = { id: string; name: string };
type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string };
const fail = (status: number, error: string) => ({ ok: false as const, status, error });
const many = (n: number) => `${n} supplier${n === 1 ? "" : "s"}`;
export const NOBODY = "Nobody else here can approve suppliers yet, and a list always needs a second person. An Admin can add someone to Procurement first.";

/** Puts the new rows up for a colleague's approval, and tells them. */
export async function submitUpload(o: { org: { id: string; name: string }; actor: Actor; fileName: string; checked: Checked[]; origin?: string }): Promise<Result<{ id: string }>> {
  const rows = o.checked.flatMap(c => c.row ?? []), team = await otherApprovers(o.org.id, o.actor.id);
  if (rows.length === 0) return fail(422, "There's nobody new in this list");
  if (team.length === 0) return fail(422, NOBODY);
  const up = await prisma.supplierUpload.create({ data: { organizationId: o.org.id, uploadedById: o.actor.id, uploadedByName: o.actor.name, fileName: o.fileName, count: rows.length, rows: rows as unknown as Prisma.InputJsonValue } });
  await logAudit({ organizationId: o.org.id, userId: o.actor.id, userName: o.actor.name, action: "SUBMITTED", entity: "SUPPLIER", entityLabel: `${o.fileName}, ${many(rows.length)}`, details: { uploadId: up.id, count: rows.length } });
  const link = `${publicBaseUrl(o.origin)}/dashboard/suppliers/upload/${up.id}`;
  await Promise.all(team.map(u => sendEmail({ to: u.email, subject: `Please check ${many(rows.length)} from ${o.actor.name}`, text: `Hello ${u.name},\n\n${o.actor.name} uploaded a list of ${many(rows.length)} you already work with (${o.fileName}). Someone else has to approve it before anyone can order from them.\n\nLook through it and approve it in one go:\n${link}\n\n${o.org.name}` }).catch(() => {})));
  return { ok: true, value: { id: up.id } };
}

/** Approves the whole list or turns it down. Whoever uploaded it can only withdraw it. */
export async function decideUpload(o: { org: { id: string; name: string }; actor: Actor; uploadId: string; approve: boolean; reason?: string }): Promise<Result<{ created: number; skipped: number }>> {
  const up = await prisma.supplierUpload.findFirst({ where: { id: o.uploadId, organizationId: o.org.id } }), mine = up?.uploadedById === o.actor.id, reason = o.reason?.trim() ?? "";
  if (!up) return fail(404, "Not found");
  if (up.status !== "WAITING") return fail(409, "This list has already been decided. Reload the page to see what happened.");
  if (o.approve && mine) return fail(403, "You uploaded this list, so someone else in Procurement or an Admin has to approve it");
  if (!o.approve && !mine && reason.length < 3) return fail(422, "Please say why");
  const decided = { decidedById: o.actor.id, decidedByName: o.actor.name, decidedAt: new Date() }, where = { id: up.id, status: "WAITING" as const };
  let created = 0;
  if (!o.approve) {
    if ((await prisma.supplierUpload.updateMany({ where, data: { ...decided, status: mine ? "WITHDRAWN" : "REJECTED", reason: reason || null } })).count === 0) return fail(409, "This list has already been decided. Reload the page to see what happened.");
  } else {
    const done = await saving(o.org.id, d => prisma.$transaction(async tx => {
      await takeTurn(tx, o.org.id);
      const claimed = await tx.supplierUpload.updateMany({ where, data: { ...decided, status: "APPROVED" } });
      if (claimed.count === 0) return null;
      const rows = (await checkAgainstFile(o.org.id, again(rowsOf(up)), tx)).flatMap(c => c.row ?? []);
      await addAll(tx, o.org.id, d, rows, { status: "ACTIVE", onboardingStage: "ACTIVE", approvedAt: new Date(), requestedById: up.uploadedById });
      await tx.supplierUpload.update({ where: { id: up.id }, data: { created: rows.length } });
      return rows.length;
    }, { timeout: 30_000 }));
    if (done === null) return fail(409, "This list has already been decided. Reload the page to see what happened.");
    created = done;
  }
  await logAudit({ organizationId: o.org.id, userId: o.actor.id, userName: o.actor.name, action: o.approve ? "APPROVED" : mine ? "CANCELLED" : "REJECTED", entity: "SUPPLIER", entityLabel: `${up.fileName}, ${many(up.count)}`, details: { uploadId: up.id, uploadedBy: up.uploadedByName, ...(o.approve && { created, skipped: up.count - created }), ...(reason && { reason }) } });
  if (!mine) {
    const who = await prisma.user.findFirst({ where: { id: up.uploadedById, organizationId: o.org.id }, select: { name: true, email: true } }), left = up.count - created;
    if (who) await sendEmail({ to: who.email, subject: `Your supplier list was ${o.approve ? "approved" : "turned down"}`, text: `Hello ${who.name},\n\n${o.approve ? `${o.actor.name} approved your list (${up.fileName}). ${many(created)} ${created === 1 ? "is" : "are"} ready to order from.${left ? ` ${many(left)} had been added in the meantime, so ${left === 1 ? "it was" : "they were"} left out.` : ""}` : `${o.actor.name} turned down your list (${up.fileName}), so nobody on it was added.\n\nReason: ${reason}`}\n\n${o.org.name}` }).catch(() => {});
  }
  return { ok: true, value: { created, skipped: up.count - created } };
}
