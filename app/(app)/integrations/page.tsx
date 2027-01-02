import { redirect } from "next/navigation";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { TonePill } from "@/components/StatusPill";
import { box, Monogram } from "@/components/SupplierParts";
import { ago } from "@/lib/format";
import { CATEGORIES, INTEGRATION_CATALOG } from "@/lib/integrations-catalog";
import { sendsText, stateOf } from "@/lib/integrations/words";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

/** Every system that can be connected, with the ones in use first. */
export default async function ConnectionsPage() {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if (profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") redirect("/home");
  const saved = await prisma.integration.findMany({ where: { organizationId: organization.id, key: { in: INTEGRATION_CATALOG.map(d => d.key) }, status: { not: "DISCONNECTED" } }, omit: { config: true } }), byKey = new Map(saved.map(s => [s.key, s]));
  const used = INTEGRATION_CATALOG.filter(d => byKey.has(d.key));
  const tile = (d: (typeof INTEGRATION_CATALOG)[number]) => {
    const s = byKey.get(d.key), now = stateOf(s), chat = d.via === "chat";
    return (
      <li key={d.key} className={`relative flex items-start gap-3.5 p-4 transition-colors has-[a:hover]:border-brand/40 has-[a:hover]:bg-brand-soft ${box}`}>
        <Monogram name={d.name} />
        <div className="min-w-0 flex-1 text-sm">
          <h3 className="font-semibold text-gray-900"><Link href={`/integrations/${d.key}`} className="outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-brand">{d.name}</Link></h3>
          <p className="mt-0.5 text-gray-600">{sendsText(d)}</p>
          {s && <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1"><TonePill label={now.label} tone={now.tone} /><span className="text-gray-500">{s.lastSyncAt ? `${chat ? "Last posted" : "Last sent"} ${ago(s.lastSyncAt)}` : chat ? "Nothing posted yet" : "Nothing sent yet"}</span></div>}
          {s?.lastError && <p className="mt-1.5 line-clamp-2 break-words text-red-700">{s.lastError}</p>}
        </div>
        <ChevronRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-gray-400" />
      </li>
    );
  };
  const grid = "mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3";

  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">Connections</h1>
      <p className="mt-1 max-w-[68ch] text-sm text-gray-600">What&apos;s approved here reaches the systems you already use, so nobody types it twice. Records go out from Ocriwa. Nothing is read back in.{profile.role !== "ADMIN" && " Only an Admin can set up or change a connection."}</p>
      {used.length > 0 && <section aria-labelledby="in-use" className="mt-8"><h2 id="in-use" className="text-base font-semibold text-gray-900">In use</h2><ul className={grid}>{used.map(tile)}</ul></section>}
      {CATEGORIES.map(c => {
        const rest = INTEGRATION_CATALOG.filter(d => d.category === c.key && !byKey.has(d.key));
        return rest.length > 0 && <section key={c.key} aria-labelledby={c.key} className="mt-8"><h2 id={c.key} className="text-base font-semibold text-gray-900">{c.label}</h2><p className="mt-0.5 text-sm text-gray-600">{c.text}</p><ul className={grid}>{rest.map(tile)}</ul></section>;
      })}
    </div>
  );
}
