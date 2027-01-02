import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { ConnectionButtons, ConnectionForm, SendAll } from "@/components/ConnectionActions";
import { TonePill } from "@/components/StatusPill";
import { box, Card, KeyFigures, Monogram, type KeyFigure } from "@/components/SupplierParts";
import { ago } from "@/lib/format";
import { defOf } from "@/lib/integrations-catalog";
import { shown } from "@/lib/integrations/config";
import { takes } from "@/lib/integrations/connectors";
import { MODULE } from "@/lib/integrations/deliver";
import { GATEWAY_SAMPLE, RELAY_SAMPLE } from "@/lib/integrations/samples";
import { unseal } from "@/lib/integrations/vault";
import { KIND, sendsText, stateOf, WHEN } from "@/lib/integrations/words";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

const PLACE = { SUPPLIER: "suppliers", ORDER: "purchase-orders", INVOICE: "invoices" } as const;
type Kind = keyof typeof PLACE;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** One connection: how it's doing, what goes across, what didn't, and its settings. */
export default async function ConnectionPage({ params }: { params: Promise<{ key: string }> }) {
  const [{ key }, result] = await Promise.all([params, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result, d = defOf(key);
  if (profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") redirect("/home");
  if (!d) notFound();
  const admin = profile.role === "ADMIN", chat = d.via === "chat", relay = d.via === "relay";
  const row = await prisma.integration.findFirst({ where: { organizationId: organization.id, key, status: { not: "DISCONNECTED" } }, include: { logs: { orderBy: { createdAt: "desc" }, take: 12 } } });
  const config = row ? unseal(row.config) : null, now = stateOf(row && !config ? { ...row, lastError: "unreadable" } : row);
  const here = { organizationId: organization.id, status: "ACTIVE" as const };
  const [links, refused, active, inErp, erpFailed] = row && !chat ? await Promise.all([
    relay ? [] : prisma.integrationLink.groupBy({ by: ["entity"], where: { integrationId: row.id, sent: { not: null } }, _count: true }),
    relay ? [] : prisma.integrationLink.findMany({ where: { integrationId: row.id, status: "FAILED", error: { not: null } }, orderBy: { updatedAt: "desc" }, take: 50, select: { id: true, entity: true, entityId: true, error: true } }),
    relay ? 0 : prisma.supplier.count({ where: here }),
    relay ? prisma.supplier.count({ where: { organizationId: organization.id, erpSyncedAt: { not: null } } }) : 0,
    relay ? prisma.supplier.findMany({ where: { organizationId: organization.id, erpSyncStatus: "FAILED" }, orderBy: { name: "asc" }, take: 50, select: { id: true, name: true } }) : [],
  ]) : [[], [], 0, 0, []];
  const ids = (k: Kind) => refused.filter(r => r.entity === k).map(r => r.entityId), of = (k: string) => links.find(l => l.entity === k)?._count ?? 0;
  const [sups, pos, invs, there] = await Promise.all([
    ids("SUPPLIER").length ? prisma.supplier.findMany({ where: { id: { in: ids("SUPPLIER") } }, select: { id: true, name: true } }) : [],
    ids("ORDER").length ? prisma.purchaseOrder.findMany({ where: { id: { in: ids("ORDER") } }, select: { id: true, poNumber: true } }) : [],
    ids("INVOICE").length ? prisma.invoice.findMany({ where: { id: { in: ids("INVOICE") } }, select: { id: true, invoiceNumber: true } }) : [],
    row && !chat && !relay ? prisma.integrationLink.findMany({ where: { integrationId: row.id, entity: "SUPPLIER", sent: { not: null } }, select: { entityId: true } }) : [],
  ]);
  const name = new Map<string, string>([...sups.map(s => [s.id, s.name] as const), ...pos.map(p => [p.id, `Order ${p.poNumber}`] as const), ...invs.map(i => [i.id, `Invoice ${i.invoiceNumber}`] as const)]);
  const missing = there.length || active ? active - await prisma.supplier.count({ where: { ...here, id: { in: there.map(t => t.entityId) } } }) : 0;
  const didnt = relay ? erpFailed.map(s => ({ id: s.id, href: `/suppliers/${s.id}`, name: s.name, why: "The last attempt failed. Open the supplier to send them again." })) : refused.map(r => ({ id: r.id, href: `/${PLACE[r.entity as Kind]}/${r.entityId}`, name: name.get(r.entityId) ?? "A record that's gone", why: r.error! }));

  const kinds = d.sends.map(k => ({ k, on: k === "NEWS" || relay || !config || takes(key, k, config), licensed: k === "NEWS" || !MODULE[k] || hasModule(organization, MODULE[k]!) }));
  const last: KeyFigure = { label: chat ? "Last posted" : "Last sent", value: row?.lastSyncAt ? cap(ago(row.lastSyncAt)) : "Never" };
  const figures: KeyFigure[] = chat ? [{ label: "Messages posted", value: String(row?.syncCount ?? 0) }, last]
    : relay ? [{ label: "Suppliers there", value: String(inErp) }, { label: "Not sent", value: String(didnt.length), warn: didnt.length > 0, note: didnt.length ? "See why below" : undefined }, last]
    : [...kinds.filter(x => x.licensed && (x.on || of(x.k) > 0)).map(x => ({ label: `${cap(x.k === "INVOICE" ? "invoices" : KIND[x.k])} there`, value: String(of(x.k)) })), { label: "Not sent", value: String(didnt.length), warn: didnt.length > 0, note: didnt.length ? "See why below" : undefined }, last];
  const sample = relay ? RELAY_SAMPLE : d.via === "gateway" ? GATEWAY_SAMPLE : null;

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <Link href="/integrations" className="text-sm font-medium text-brand underline-offset-2 hover:underline">Connections</Link>
      <header className="mt-4 flex flex-wrap items-start gap-4">
        <Monogram name={d.name} large />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h1 className="text-2xl font-semibold text-gray-900">{d.name}</h1><TonePill label={now.label} tone={now.tone} /></div>
          <p className="mt-1 text-sm text-gray-600">{sendsText(d)}</p>
        </div>
        {row && admin && <ConnectionButtons id={row.id} itemKey={d.key} name={d.name} paused={row.status !== "CONNECTED"} chat={chat} />}
      </header>
      {row && !config && <p role="alert" className="mt-5 text-sm text-red-700">The saved details can&apos;t be opened any more, so nothing is sent. {admin ? "Enter them again below." : "Ask an Admin to enter them again."}</p>}
      {row && <div className="mt-6"><KeyFigures figures={figures} label={`How ${d.name} is doing`} /></div>}

      {row && admin && !chat && !relay && row.status === "CONNECTED" && (
        <Card className="mt-4" title={missing > 0 ? `${missing} approved ${missing === 1 ? "supplier isn't" : "suppliers aren't"} in ${d.name} yet` : didnt.length > 0 ? "Some records didn't get through" : active ? `Every approved supplier is in ${d.name}` : "No supplier is approved yet"} note={missing > 0 ? "New ones go by themselves. Those you approved before connecting go when you send them." : didnt.length > 0 ? "Once the reason is fixed, send them again." : "New ones go by themselves as soon as they're approved."}>
          <SendAll id={row.id} name={d.name} waiting={missing > 0 || didnt.length > 0} />
        </Card>
      )}
      {didnt.length > 0 && (
        <Card className="mt-4" title="Not sent" note={relay ? undefined : "No answer is tried again every day. A refusal is tried a few times, and again when the record or the connection changes."}>
          <ul className="mt-3 divide-y divide-gray-100">{didnt.slice(0, 12).map(x => <li key={x.id} className="py-2.5 text-sm"><Link href={x.href} className="font-medium text-gray-900 underline-offset-2 hover:text-brand hover:underline">{x.name}</Link><p className="mt-0.5 break-words text-gray-600">{x.why}</p></li>)}</ul>
          {didnt.length > 12 && <p className="mt-2 text-sm text-gray-500">And {didnt.length - 12}{didnt.length === 50 ? " or more" : ""} others</p>}
        </Card>
      )}

      <div className={`${row ? "mt-4" : "mt-6"} grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]`}>
        <div className="min-w-0 space-y-4">
          {admin && (
            <Card title={row ? "Connection details" : `Connect ${d.name}`} note={row ? undefined : d.need}>
              <ConnectionForm itemKey={d.key} name={d.name} fields={d.fields} connected={!!row} saved={config ? shown(d, config) : null} bank={relay} chat={chat} />
            </Card>
          )}
          {sample && (
            <details className={`p-5 text-sm ${box}`}>
              <summary className="cursor-pointer font-medium text-brand">What is sent, for your integration team</summary>
              <div className="mt-3 max-w-[68ch] space-y-3 text-gray-600">{sample.text.map(t => <p key={t}>{t}</p>)}</div>
              <pre tabIndex={0} className="mt-3 overflow-x-auto rounded-lg border border-gray-200 bg-gray-50 p-4 font-mono text-xs leading-5 text-gray-800">{sample.json}</pre>
            </details>
          )}
          {row && row.logs.length > 0 && (
            <Card title="Lately">
              <ul className="mt-3 divide-y divide-gray-100">{row.logs.map(l => <li key={l.id} className="flex items-baseline justify-between gap-4 py-2.5 text-sm"><span className={`min-w-0 break-words ${l.level === "ERROR" ? "text-red-700" : "text-gray-700"}`}>{l.message}</span><span className="shrink-0 text-gray-500">{ago(l.createdAt)}</span></li>)}</ul>
            </Card>
          )}
        </div>
        <div className="min-w-0 space-y-4">
          <Card title="What goes across">
            <dl className="mt-3 space-y-4 text-sm">
              {kinds.map(x => <div key={x.k}><dt className="flex items-baseline justify-between gap-3 font-medium text-gray-900">{cap(KIND[x.k])}{row && (!x.on || !x.licensed) && <span className="font-normal text-gray-500">{x.licensed ? "Switched off" : "Not in your plan"}</span>}</dt><dd className="mt-0.5 text-gray-600">{relay ? "From the supplier's page the first time. After that, changes to them, their sites and their approved bank accounts go by themselves." : WHEN[x.k]}</dd></div>)}
            </dl>
          </Card>
          {(d.limits || row) && <Card title="Good to know"><div className="mt-2 space-y-2 text-sm text-gray-600">{row && <p>{d.need}</p>}{d.limits && <p>{d.limits}</p>}{d.sends.includes("INVOICE") && <p>If someone stops an approved invoice here later, stop it in {d.name} too.</p>}{!admin && <p>Only an Admin can set up or change a connection.</p>}</div></Card>}
        </div>
      </div>
    </div>
  );
}
