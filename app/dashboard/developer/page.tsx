import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ApiAccess } from "@/components/developer/ApiAccess";
import { Code } from "@/components/developer/Code";
import { textButton } from "@/components/styles";
import { Head } from "@/components/settings/parts";
import { ENDPOINTS } from "@/lib/api-reference";
import { publicBaseUrl } from "@/lib/contracts";
import { ago } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Developer" };
const TABS = { systems: "Connected systems", start: "Getting started", reference: "Reference" } as const;
type Tab = keyof typeof TABS;

export default async function DeveloperPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  if (result.profile.role !== "ADMIN") redirect("/dashboard");
  const asked = (await searchParams).tab, tab: Tab = typeof asked === "string" && Object.hasOwn(TABS, asked) ? (asked as Tab) : "systems", base = publicBaseUrl();
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">Developer</h1>
      <p className="mt-1 max-w-[62ch] text-sm text-gray-600">Let your own systems read from Ocriwa and add to it. For your technical team.</p>
      <nav aria-label="Developer" className="mb-7 mt-5 flex gap-6 overflow-x-auto border-b border-gray-200">{(Object.keys(TABS) as Tab[]).map(t => <Link key={t} href={`/dashboard/developer?tab=${t}`} aria-current={t === tab ? "page" : undefined} className={`-mb-px whitespace-nowrap border-b-2 pb-2.5 text-sm font-medium ${t === tab ? "border-brand text-brand" : "border-transparent text-gray-600 hover:text-gray-900"}`}>{TABS[t]}</Link>)}</nav>
      <div className="max-w-3xl">
        {tab === "systems" && <Systems organizationId={result.organization.id} />}
        {tab === "start" && <Start base={base} />}
        {tab === "reference" && <Reference base={base} />}
      </div>
    </div>
  );
}

async function Systems({ organizationId }: { organizationId: string }) {
  const clients = await prisma.apiClient.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, select: { id: true, name: true, description: true, clientId: true, scopes: true, active: true, lastUsedAt: true } });
  return <ApiAccess clients={clients.map(({ lastUsedAt, ...c }) => ({ ...c, lastUsed: lastUsedAt ? ago(lastUsedAt) : null }))} />;
}

function Start({ base }: { base: string }) {
  const steps = [
    { title: "Add the system", text: "Under Connected systems, name it and choose what it may do. You get a client ID and a secret." },
    { title: "Get an access token", text: "It lasts an hour. Ask for a new one when it runs out.", code: `curl -X POST ${base}/api/oauth2/token \\\n  -d "grant_type=client_credentials" \\\n  -d "client_id=YOUR_CLIENT_ID" \\\n  -d "client_secret=YOUR_SECRET" \\\n  -d "scope=requisitions:read"` },
    { title: "Send it with each call", text: "This reads your latest requests.", code: `curl "${base}/api/v1/requisitions?limit=10" \\\n  -H "Authorization: Bearer YOUR_TOKEN"` },
  ];
  return (
    <section>
      <Head title="Getting started"><a href="/api/developer/postman" download className={`${textButton} py-2`}>Download for Postman</a></Head>
      <ol className="space-y-7">{steps.map((s, i) => <li key={s.title}><h3 className="text-base font-semibold text-gray-900">{i + 1}. {s.title}</h3><p className="mt-1 text-sm text-gray-600">{s.text}</p>{s.code && <Code text={s.code} />}</li>)}</ol>
    </section>
  );
}

function Reference({ base }: { base: string }) {
  return (
    <section>
      <Head title="Reference" note={<>Every address starts with {base}. Lists come back in pages, with offset and limit.</>} />
      <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">{ENDPOINTS.map(e => (
        <li key={`${e.method} ${e.path}`}><details className="group px-5"><summary className="flex cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-0.5 py-4 text-sm"><span className="w-12 shrink-0 font-semibold text-brand">{e.method}</span><span className="min-w-0 break-all font-mono text-[13px] text-gray-900">{e.path}</span><span className="w-full text-gray-600 sm:pl-15">{e.description}</span></summary>
          <div className="space-y-4 pb-5 text-sm text-gray-600">{e.scope && <p>Needs <span className="font-mono text-[13px] text-gray-900">{e.scope}</span></p>}{e.params && <p>You can add <span className="font-mono text-[13px] text-gray-900">{e.params.join(", ")}</span></p>}{e.body && <div>Send<Code text={e.body} /></div>}<div>You get back<Code text={e.response} /></div></div></details></li>))}</ul>
    </section>
  );
}
