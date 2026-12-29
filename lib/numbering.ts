import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

// Every reference people see (PO-2026-00012, SUP-104) comes from here, so they all behave the same.
const year = () => `${new Date().getFullYear()}-`;
const KINDS = {
  ORDER: { table: "PurchaseOrder", column: "poNumber", prefix: () => `PO-${year()}`, pad: 5, first: 1 },
  REQUEST: { table: "Requisition", column: "requisitionNumber", prefix: () => `REQ-${year()}`, pad: 5, first: 1 },
  INVOICE: { table: "Invoice", column: "internalNumber", prefix: () => `INV-${year()}`, pad: 5, first: 1 },
  RECEIPT: { table: "GoodsReceipt", column: "receiptNumber", prefix: () => `GR-${year()}`, pad: 5, first: 1 },
  CONTRACT: { table: "Contract", column: "contractNumber", prefix: () => `CON-${year()}`, pad: 5, first: 1 },
  SOURCING: { table: "SourcingEvent", column: "eventNumber", prefix: () => `RFX-${year()}`, pad: 5, first: 1 },
  SUPPLIER: { table: "Supplier", column: "code", prefix: () => "SUP-", pad: 3, first: 101 },
};
export type Numbered = keyof typeof KINDS;

/**
 * One more than the highest in use. Counting rows instead would hand out a number twice as soon as an older record is
 * gone. After losing a race it skips ahead a little, so several people saving together don't keep colliding.
 */
export async function nextNumber(kind: Numbered, organizationId: string, attempt = 0): Promise<string> {
  const k = KINDS[kind], prefix = k.prefix(), col = Prisma.raw(`"${k.column}"`);
  // Compared as numbers: as text, 99999 sorts after 100000. Codes people typed themselves in another shape are ignored.
  const [row] = await prisma.$queryRaw<{ top: number | null }[]>`
    SELECT max(substr(${col}, ${prefix.length + 1}::int)::int) AS top FROM ${Prisma.raw(`"${k.table}"`)}
    WHERE "organizationId" = ${organizationId} AND ${col} ~ ${`^${prefix}[0-9]{1,9}$`}`;
  const n = Math.max(k.first, (row?.top ?? 0) + 1) + (attempt ? Math.floor(Math.random() * attempt * 4) : 0);
  return prefix + String(n).padStart(k.pad, "0");
}

/** Whether a save failed only because someone else took this kind of number first. */
export function numberTaken(kind: Numbered, e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && String((e.meta as { target?: unknown })?.target ?? "").includes(KINDS[kind].column);
}

const TRIES = 10;
/**
 * Saves something under the next number, choosing another if it was just taken. `save` can run more than once, so it must
 * do nothing but the save. If that's a transaction, pass the whole of it: a collision undoes everything in it.
 */
export async function withNumber<T>(kind: Numbered, organizationId: string, save: (number: string) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const number = await nextNumber(kind, organizationId, attempt);
    try { return await save(number); }
    catch (e) { if (!numberTaken(kind, e)) throw e; }
    await new Promise(r => setTimeout(r, Math.random() * 40 * (attempt + 1)));
  }
  throw new Error("A lot is being saved at the same moment. Please try again");
}
