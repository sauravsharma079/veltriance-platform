import { createHash } from "node:crypto";
import type { LicenseModule } from "@prisma/client";
import { after } from "next/server";
import { errorDetail, errorMessage } from "@/lib/errors";
import { OutboundError, sendOutbound } from "@/lib/erp/outbound";
import { LINKED_KEYS } from "@/lib/integrations-catalog";
import { ConnectorError, CONNECTORS, takes, type Io } from "@/lib/integrations/connectors";
import { loadRecord, printOf, type Entity } from "@/lib/integrations/records";
import { seal, unseal, type Config } from "@/lib/integrations/vault";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";

// Sends suppliers, orders and approved invoices to the systems a workspace has connected. What each of them has is
// remembered, so nothing goes twice, a change is never missed, and what didn't get through is tried again every day.

export const MODULE: Record<Entity, LicenseModule | null> = { SUPPLIER: null, ORDER: "INTAKE_TO_PO", INVOICE: "INVOICING" };
/** Refused this many times, it needs a person. It's tried again once the record or the connection changes. */
const GIVE_UP = 5, BUSY = 120_000;
type Row = { id: string; key: string; name: string; organizationId: string; config: unknown };
export type Outcome = { state: "same" | "sent" | "failed" | "skipped"; message: string };

export const ioFor = (integration: { id: string } | null, config: Config): Io => ({
  send: (url, o) => sendOutbound(url, o), now: Date.now,
  // Only while it's being tried out is there nothing to save to.
  keep: async changed => { Object.assign(config, changed); if (integration) await prisma.integration.update({ where: { id: integration.id }, data: { config: seal(config) } }); },
});
/** Words an Admin can act on. Anything unexpected is logged, not shown. */
export function plainly(e: unknown, name: string): string {
  if (e instanceof ConnectorError) return e.message;
  if (e instanceof OutboundError) return `Couldn't reach ${name}: ${e.message}.`;
  console.error("[connections]", errorDetail(e));
  return `${name} couldn't be updated: ${errorMessage(e, "something went wrong on our side")}.`;
}

/** One record to one system. Its supplier goes first when they aren't there yet. */
export async function deliver(to: Row, entity: Entity, entityId: string, again = false): Promise<Outcome> {
  const config = unseal(to.config);
  if (!config) return fail(to, "The saved details can't be opened any more. Enter them again.");
  if (!takes(to.key, entity, config)) return { state: "skipped", message: "" };
  const record = await loadRecord(to.organizationId, entity, entityId);
  if ("not" in record) return { state: "skipped", message: record.not };
  const print = printOf(record), at = { integrationId_entity_entityId: { integrationId: to.id, entity, entityId } };
  const link = await prisma.integrationLink.upsert({ where: at, create: { integrationId: to.id, entity, entityId, status: "FAILED" }, update: {} });
  if (link.status === "SENT" && link.sent === print) return { state: "same", message: `${to.name} already has the latest version.` };
  // Someone blocked before they ever reached it has no business there.
  if (record.kind === "SUPPLIER" && !record.active && !link.externalId) { await prisma.integrationLink.delete({ where: at }).catch(() => {}); return { state: "skipped", message: `${record.name} isn't in use.` }; }
  if (link.tries >= GIVE_UP && !again) return { state: "failed", message: link.error ?? "" };
  // Two people pressing at once, or the daily run meeting one of them, would otherwise make two of it there.
  const mine = await prisma.integrationLink.updateMany({ where: { id: link.id, OR: [{ status: { not: "SENDING" } }, { updatedAt: { lt: new Date(Date.now() - BUSY) } }] }, data: { status: "SENDING" } });
  if (mine.count === 0) return { state: "skipped", message: "It's being sent right now." };

  let error: string | null = null, refused = false, externalId = link.externalId;
  try {
    let supplier: string | null = null;
    if (record.kind !== "SUPPLIER") {
      const first = await deliver(to, "SUPPLIER", record.supplier.id, again);
      supplier = (await prisma.integrationLink.findUnique({ where: { integrationId_entity_entityId: { integrationId: to.id, entity: "SUPPLIER", entityId: record.supplier.id } }, select: { externalId: true } }))?.externalId ?? null;
      if (!supplier && first.state !== "sent" && first.state !== "same") throw new ConnectorError(`${record.supplier.name} isn't in ${to.name} yet. ${first.message}`.trim());
    }
    const once = createHash("sha256").update(`${link.id}:${print}:${link.tries}`).digest("hex").slice(0, 36);
    externalId = await CONNECTORS[to.key].send(config, record, { id: link.externalId, supplier, once }, ioFor(to, config)) ?? externalId;
  } catch (e) { error = plainly(e, to.name); refused = e instanceof ConnectorError; }

  const what = record.kind === "SUPPLIER" ? record.name : `${record.kind === "ORDER" ? "Order" : "Invoice"} ${record.number}`, message = error ? `${what} wasn't sent. ${error}` : `${what} sent${externalId && externalId !== record.number ? ` as ${externalId}` : ""}.`;
  await prisma.$transaction([
    // No answer isn't a refusal: it's tried again as the same sending, in case the first one did arrive.
    prisma.integrationLink.update({ where: { id: link.id }, data: error ? { status: "FAILED", error, ...(refused && { tries: { increment: 1 } }) } : { status: "SENT", error: null, tries: 0, sent: print, externalId } }),
    prisma.integration.update({ where: { id: to.id }, data: error ? { errorCount: { increment: 1 }, lastError: message } : { syncCount: { increment: 1 }, lastSyncAt: new Date(), lastError: null } }),
    prisma.integrationLog.create({ data: { integrationId: to.id, level: error ? "ERROR" : "SUCCESS", event: error ? "SYNC_ERROR" : "SYNC_SUCCESS", message, meta: { entity, entityId } } }),
  ]);
  return { state: error ? "failed" : "sent", message };
}
async function fail(to: Row, message: string): Promise<Outcome> {
  await prisma.integration.update({ where: { id: to.id }, data: { lastError: message } });
  return { state: "failed", message };
}

const LINKED = { key: { in: LINKED_KEYS }, status: "CONNECTED" };
const ROW = { id: true, key: true, name: true, organizationId: true, config: true } as const;
/** To every system that takes this kind of record. One that fails doesn't hold up the next. */
export async function deliverAll(organizationId: string, entity: Entity, entityId: string): Promise<Outcome[]> {
  const to = await prisma.integration.findMany({ where: { organizationId, ...LINKED }, select: ROW });
  if (!to.length) return [];
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { licensedModules: true, licenseExpiresAt: true } }), need = MODULE[entity];
  if (!org || (org.licenseExpiresAt && org.licenseExpiresAt < new Date()) || (need && !hasModule(org, need))) return [];
  return Promise.all(to.map(x => deliver(x, entity, entityId).catch((e): Outcome => ({ state: "failed", message: plainly(e, x.name) }))));
}
/** Starts after the current answer, and never delays or breaks what the person was doing. */
export function tellOthers(organizationId: string, entity: Entity, entityId: string): void {
  try { after(() => deliverAll(organizationId, entity, entityId).then(() => {}, e => console.error("[connections] not sent:", errorDetail(e)))); }
  catch { /* not answering a request, e.g. in a script: the daily run picks it up if it's there already */ }
}

/** Every approved supplier who isn't there yet, and whatever was refused. As many as fit in the time; `left` says how many didn't. */
export async function sendEveryone(to: Row, ms = 40_000): Promise<{ sent: number; failed: number; left: number; problem: string | null }> {
  const started = Date.now(), links = await prisma.integrationLink.findMany({ where: { integrationId: to.id }, select: { entity: true, entityId: true, status: true } }), there = new Set(links.filter(l => l.entity === "SUPPLIER" && l.status === "SENT").map(l => l.entityId));
  const suppliers = (await prisma.supplier.findMany({ where: { organizationId: to.organizationId, status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true } })).filter(s => !there.has(s.id));
  const jobs: [Entity, string][] = [...suppliers.map((s): [Entity, string] => ["SUPPLIER", s.id]), ...links.filter(l => l.status !== "SENT" && l.entity !== "SUPPLIER").map((l): [Entity, string] => [l.entity as Entity, l.entityId])];
  const out = { sent: 0, failed: 0, left: jobs.length, problem: null as string | null };
  let lost = 0;
  // One at a time: sign-in details may be replaced on the way, and accounting systems allow few at once.
  for (const [entity, id] of jobs) {
    if (Date.now() - started > ms || lost >= 5) break;
    const fresh = await prisma.integration.findFirst({ where: { id: to.id, status: "CONNECTED" }, select: ROW });
    if (!fresh) break;
    const r = await deliver(fresh, entity, id, true).catch((e): Outcome => ({ state: "failed", message: plainly(e, to.name) }));
    out.left--; if (r.state === "sent") { out.sent++; lost = 0; } if (r.state === "failed") { out.failed++; lost++; out.problem ??= r.message; }
  }
  return out;
}

/** The daily round: what didn't get through, and suppliers who changed without anyone saying so. */
export async function keepOthersCurrent(ms = 45_000): Promise<{ sent: number; failed: number }> {
  const started = Date.now(), out = { sent: 0, failed: 0 }, systems = await prisma.integration.findMany({ where: LINKED, select: { ...ROW, organization: { select: { licenseExpiresAt: true } } } });
  for (const { organization, ...to } of systems) {
    if (organization.licenseExpiresAt && organization.licenseExpiresAt < new Date()) continue;
    const all = await prisma.integrationLink.findMany({ where: { integrationId: to.id, OR: [{ status: { not: "SENT" }, tries: { lt: GIVE_UP } }, { entity: "SUPPLIER", status: "SENT" }] }, orderBy: [{ status: "asc" }, { updatedAt: "asc" }], select: { entity: true, entityId: true, status: true, updatedAt: true } });
    // Only those who were changed since, so a long list doesn't use up the time.
    const there = all.filter(l => l.status === "SENT").map(l => l.entityId), changed = new Map((await prisma.supplier.findMany({ where: { id: { in: there } }, select: { id: true, updatedAt: true, onboardingProfile: { select: { updatedAt: true } } } })).map(s => [s.id, Math.max(s.updatedAt.getTime(), s.onboardingProfile?.updatedAt.getTime() ?? 0)]));
    const links = all.filter(l => l.status !== "SENT" || (changed.get(l.entityId) ?? 0) > l.updatedAt.getTime());
    for (let i = 0, lost = 0; i < links.length && lost < 3 && Date.now() - started < ms; i++) {
      const fresh = await prisma.integration.findUnique({ where: { id: to.id }, select: ROW });
      if (!fresh) break;
      const r = await deliver(fresh, links[i].entity as Entity, links[i].entityId).catch((): Outcome => ({ state: "failed", message: "" }));
      if (r.state === "sent") { out.sent++; lost = 0; } else if (r.state === "failed") { out.failed++; lost++; }
    }
  }
  return out;
}

