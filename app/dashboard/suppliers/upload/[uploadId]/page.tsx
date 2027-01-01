import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Heading, Panel } from "@/components/RecordPage";
import { DecideUpload } from "@/components/SupplierUpload";
import { ago, day } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/supabase/server";
import { recheck, rowsOf, tally } from "@/lib/supplier-upload";

export const metadata: Metadata = { title: "Supplier list" };
const them = (n: number) => `${n} supplier${n === 1 ? "" : "s"}`;

export default async function SupplierListPage({ params }: { params: Promise<{ uploadId: string }> }) {
  const [{ uploadId }, result] = await Promise.all([params, getCurrentUser()]);
  if (!result?.profile) redirect("/login");
  const { profile, organization } = result;
  const up = profile.role === "PROCUREMENT" || profile.role === "ADMIN" ? await prisma.supplierUpload.findFirst({ where: { id: uploadId, organizationId: organization.id } }) : null;
  if (!up) notFound();
  const waiting = up.status === "WAITING", mine = up.uploadedById === profile.id, rows = rowsOf(up);
  const out = new Map(waiting ? (await recheck(up)).filter(c => c.result !== "new" && c.result !== "site").map(c => [c.line, c.why]) : []), left = rows.length - out.size, skipped = up.count - (up.created ?? 0);
  const noMail = rows.filter(r => !r.contactEmail && !r.siteOf && !out.has(r.line)).length;
  return (
    <div className="max-w-6xl px-4 py-8 md:px-8">
      <Link href="/dashboard/suppliers" className="text-sm font-medium text-brand underline-offset-2 hover:underline">Back to suppliers</Link>
      <h1 className="mt-3 break-words text-2xl font-semibold text-gray-900">{tally(rows)} from {up.uploadedByName}</h1>
      <p className="mt-1 break-words text-sm text-gray-600">{up.fileName}, uploaded {ago(up.createdAt)}</p>

      <div className="mt-6 max-w-3xl">
        {waiting ? (
          <Panel title={mine ? "Waiting for a colleague" : left === 1 ? `Approve this ${rows.find(r => !out.has(r.line))?.siteOf ? "site" : "supplier"}?` : `Approve all ${left}?`}>
            <p className="mt-1 text-sm text-gray-600">{mine ? "Someone else in Procurement or an Admin has to approve the list. They've been asked, and you get an email when they decide." : "Once approved, people can order from them straight away, without onboarding. Look for names you don't recognise and email addresses that don't belong to the company."}</p>
            {out.size > 0 && <p className="mt-3 text-sm text-amber-800">{tally(rows.filter(r => out.has(r.line)))} can&apos;t be added any more and will be left out. They&apos;re marked below.</p>}
            {noMail > 0 && <p className="mt-3 text-sm text-gray-600">{noMail} {noMail === 1 ? "has" : "have"} no email address, so orders can&apos;t be emailed to them yet.</p>}
            <DecideUpload id={up.id} mine={mine} count={left} what={tally(rows.filter(r => !out.has(r.line)))} />
          </Panel>
        ) : (
          <Panel title={{ APPROVED: "Approved", REJECTED: "Turned down", WITHDRAWN: "Withdrawn" }[up.status as string] ?? up.status}>
            <p className="mt-1 break-words text-sm text-gray-600">{up.decidedByName}, {up.decidedAt && day(up.decidedAt)}. {up.status === "APPROVED" ? `${rows.some(r => r.siteOf) ? `${up.created ?? 0} of ${up.count}` : them(up.created ?? 0)} added.${skipped > 0 ? ` ${skipped} left out, because they had been added in the meantime.` : ""}` : `Nobody on it was added.${up.reason ? ` Reason: ${up.reason}` : ""}`}</p>
          </Panel>
        )}
      </div>

      <div className="mt-10"><Heading>The list</Heading></div>
      <ul className="mt-3 divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
        {rows.map(r => (
          <li key={r.line} className={`grid gap-x-6 gap-y-0.5 px-5 py-3 text-sm md:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_minmax(0,3fr)] ${out.has(r.line) ? "bg-gray-50 text-gray-500" : ""}`}>
            <span className="min-w-0"><span className={`block break-words font-medium ${out.has(r.line) ? "" : "text-gray-900"}`}>{r.siteOf ?? r.name}{r.site && `, ${r.site}`}</span><span className="block break-words text-gray-500">{[r.siteOf ? "Another of their sites" : r.code, !r.siteOf && r.category, r.taxId && `Tax ID ${r.taxId}`].filter(Boolean).join(" · ")}</span>{out.has(r.line) && <span className="block break-words text-amber-800">Left out: {out.get(r.line)}</span>}</span>
            <span className="min-w-0"><span className="block break-all">{r.contactEmail ?? "No email"}</span><span className="block break-words text-gray-500">{[r.contactName, r.contactPhone].filter(Boolean).join(", ")}</span></span>
            <span className="min-w-0 break-words text-gray-500">{[r.city, r.country].filter(Boolean).join(", ")}{(r.paymentTerms || r.currency) && <span className="block">{[r.paymentTerms, r.currency].filter(Boolean).join(", ")}</span>}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
