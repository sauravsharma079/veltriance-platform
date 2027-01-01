import { redirect } from "next/navigation";
import { ConnectSystem } from "@/components/ConnectionActions";
import { Heading } from "@/components/RecordPage";
import { TonePill } from "@/components/StatusPill";
import { ago } from "@/lib/format";
import { INTEGRATION_CATALOG, canConnect } from "@/lib/integrations-catalog";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

const SENT = `{
  "externalId": "5b1f…", "code": "SUP-00012", "name": "Nova Industries", "status": "ACTIVE",
  "taxId": "…", "address": { … }, "contact": { … }, "paymentTerms": "Net 30", "currency": "INR",
  "bank": { "name": "State Bank", "accountNumber": "…", "routingNumber": "…", "accountHolder": "…" },
  "sites": [
    { "externalId": "9c02…", "name": "Main site", "main": true, "active": true,
      "takesOrders": true, "shipsGoods": true, "payTo": "SUPPLIER_ACCOUNT", "bank": null, … },
    { "externalId": "e771…", "name": "Pune plant", "code": "PUN", "main": false, "active": true,
      "takesOrders": true, "shipsGoods": true, "taxId": "…",
      "address": { "line1": "…", "city": "Pune", "state": "…", "postalCode": "…", "country": "India" },
      "contact": { "name": "…", "email": "…", "phone": "…" }, "paymentTerms": "Net 30", "currency": "INR",
      "payTo": "OWN_ACCOUNT",
      "bank": { "name": "HDFC Bank", "accountNumber": "…", "routingNumber": "…", "swiftCode": null,
                "accountHolder": "…", "country": "India" } }
  ]
}`;

/** Says only what works today: supplier records go out to an ERP. Nothing comes back in, and nothing else is sent. */
export default async function ConnectionsPage() {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if (profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") redirect("/dashboard");
  const saved = await prisma.integration.findMany({ where: { organizationId: organization.id, key: { in: INTEGRATION_CATALOG.map(d => d.key) } }, omit: { config: true } });
  const byKey = new Map(saved.map(s => [s.key, s]));
  // Anything connected before it was withdrawn stays visible, so it can be removed.
  const usable = INTEGRATION_CATALOG.filter(d => canConnect(d.key) || byKey.has(d.key)), later = INTEGRATION_CATALOG.filter(d => !usable.includes(d));

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">Connections</h1>
      <p className="mt-1 max-w-[68ch] text-sm text-gray-600">Send supplier records from Ocriwa to your ERP, so nobody types them twice. You send each one from the supplier&apos;s page the first time. After that, changes to them, their sites and their approved bank accounts are sent by themselves. Orders and invoices aren&apos;t sent yet, and nothing is read back from the ERP.</p>
      <section className="mt-8 max-w-3xl">
        <Heading>ERP systems</Heading>
        <ul className="mt-3 divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
          {usable.map(d => {
            const s = byKey.get(d.key), on = s?.status === "CONNECTED";
            return (
              <li key={d.key} className="px-5 py-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h3 className="text-sm font-medium text-gray-900">{d.name}</h3>{s && <TonePill {...(on ? { label: "Set up", tone: "good" as const } : { label: "Paused", tone: "quiet" as const })} />}</div>
                {s && <p className="mt-0.5 break-words text-sm text-gray-500">{s.lastSyncAt ? `Last supplier sent ${ago(s.lastSyncAt)}` : "No supplier sent yet"}{s.lastError && <span className="block text-red-700">Last problem: {s.lastError}</span>}</p>}
                {profile.role === "ADMIN" && <ConnectSystem id={s?.id ?? null} itemKey={d.key} name={d.name} fields={canConnect(d.key) ? d.fields : []} />}
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-sm text-gray-600">{profile.role === "ADMIN" ? "Your integration team needs to set up a web address on your side that accepts the records, at /veltriance/suppliers." : "Only an Admin can set up or remove a connection."}</p>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium text-brand">What is sent, for your integration team</summary>
          <div className="mt-3 max-w-[68ch] space-y-3 text-gray-600">
            <p>Each supplier is one record with everything about them, sent again in full when something changes. Use externalId to find the one you already have. A site that&apos;s no longer in the list was removed.</p>
            <p>payTo says where a site&apos;s money goes. SUPPLIER_ACCOUNT is the supplier&apos;s own account. OWN_ACCOUNT is the one under the site. ON_HOLD means nobody has approved an account yet, so nothing should be paid for that site. The supplier&apos;s own account is empty in the same way until someone approves it.</p>
          </div>
          <pre tabIndex={0} className="mt-3 max-w-3xl overflow-x-auto rounded-lg border border-gray-200 bg-white p-4 font-mono text-xs leading-5 text-gray-800">{SENT}</pre>
        </details>
      </section>
      <section className="mt-10 max-w-3xl">
        <Heading>Not available yet</Heading>
        <p className="mt-1 text-sm text-gray-600">{later.map(d => d.name).join(", ")}</p>
      </section>
    </div>
  );
}
