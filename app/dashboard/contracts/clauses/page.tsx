import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ClauseActions, ClauseForm } from "@/components/ContractActions";
import { TonePill } from "@/components/StatusPill";
import { hasModule } from "@/lib/licensing";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";

export default async function ClausesPage() {
  const result = await getCurrentUser();
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  if ((profile.role !== "PROCUREMENT" && profile.role !== "ADMIN") || !hasModule(organization, "CONTRACTS")) notFound();
  const clauses = await prisma.contractClause.findMany({ where: { organizationId: organization.id }, orderBy: [{ category: "asc" }, { title: "asc" }], select: { id: true, title: true, category: true, body: true, fallbackBody: true, guidance: true, required: true, active: true } });
  const groups = [...Map.groupBy(clauses, c => c.category)];
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <Link href="/dashboard/contracts" className="text-sm font-medium text-brand underline-offset-2 hover:underline">Contracts</Link>
      <h1 className="mt-2 text-2xl font-semibold text-gray-900">Clause library</h1>
      <p className="mt-1 max-w-[72ch] text-sm text-gray-600">Your usual wording, and how far you&apos;re willing to move from it. The assistant writes from this, and checks what suppliers send back against it.</p>
      <div className="mt-6 max-w-3xl"><ClauseForm label="Add a clause" /></div>
      {clauses.length === 0 ? <p className="mt-6 max-w-3xl rounded-xl border border-gray-200 bg-white px-6 py-12 text-center text-sm text-gray-600">No clauses yet. Payment, liability, confidentiality and ending the contract are good ones to start with.</p> : (
        <div className="mt-10 max-w-3xl space-y-10">
          {groups.map(([category, list]) => (
            <section key={category}>
              <h2 className="text-base font-semibold text-gray-900">{category}</h2>
              <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
                {list.map(c => (
                  <li key={c.id} className="py-5">
                    <div className="flex flex-wrap items-center gap-2.5"><h3 className="break-words text-sm font-semibold text-gray-900">{c.title}</h3>{c.required && <TonePill label="Always included" tone="waiting" />}{!c.active && <TonePill label="Not in use" tone="quiet" />}</div>
                    <p className={`mt-2 max-w-[68ch] whitespace-pre-line break-words text-sm ${c.active ? "text-gray-900" : "text-gray-500"}`}>{c.body}</p>
                    {c.fallbackBody && <div className="mt-3"><p className="text-sm text-gray-500">You&apos;d settle for</p><p className="mt-0.5 max-w-[68ch] whitespace-pre-line break-words text-sm text-gray-700">{c.fallbackBody}</p></div>}
                    {c.guidance && <div className="mt-3"><p className="text-sm text-gray-500">When it&apos;s fine to give way</p><p className="mt-0.5 max-w-[68ch] whitespace-pre-line break-words text-sm text-gray-700">{c.guidance}</p></div>}
                    <ClauseActions clause={c} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
