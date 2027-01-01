import type { SupplierDocument } from "@prisma/client";
import { DocumentStatusPill } from "@/components/StatusPill";
import { DocumentActions, UploadDocument } from "@/components/SupplierActions";
import { day } from "@/lib/format";
import { DOC_TYPE_LABELS, requirementsFor } from "@/lib/onboarding-requirements";

/** A document past its date shows as expired, whatever was decided about it. */
export const documentsShown = (all: SupplierDocument[], now = new Date()) => all.map(d => ({ ...d, shown: d.status !== "REJECTED" && d.expiryDate && d.expiryDate < now ? "EXPIRED" : d.status, hasFile: /^https?:/.test(d.fileUrl) }));

/** A supplier's documents, and a way to add one. On their page and in their risk file. */
export function SupplierDocuments({ supplierId, country, docs, manage, work }: { supplierId: string; country: string | null; docs: ReturnType<typeof documentsShown>; /** May accept or reject them. */ manage: boolean; /** May add one. */ work: boolean }) {
  return (
    <>
      {docs.length === 0 ? <p className="mt-2 text-sm text-gray-600">None yet.</p> : (
        <ul className="mt-3 divide-y divide-gray-200 border-y border-gray-200">
          {docs.map(d => (
            <li key={d.id} className="py-3.5">
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900">{DOC_TYPE_LABELS[d.type] ?? d.type.replace(/_/g, " ").toLowerCase()}</p>
                  <p className="break-words text-sm text-gray-500">{d.hasFile ? <a href={`/api/suppliers/${supplierId}/documents/${d.id}/file`} target="_blank" rel="noopener noreferrer" className="text-brand underline-offset-2 hover:underline">{d.name}</a> : `${d.name} (no file attached)`}{d.expiryDate && `, ${d.shown === "EXPIRED" ? "expired" : "valid until"} ${day(d.expiryDate)}`}</p>
                  {d.status === "REJECTED" && d.rejectedNote && <p className="mt-1 break-words text-sm text-red-700">{d.rejectedNote}</p>}
                </div>
                <DocumentStatusPill status={d.shown} />
              </div>
              {manage && <DocumentActions supplierId={supplierId} docId={d.id} status={d.shown} hasFile={d.hasFile} />}
            </li>
          ))}
        </ul>
      )}
      {work && <UploadDocument supplierId={supplierId} types={[...new Set([...requirementsFor(country).requiredDocs, ...Object.keys(DOC_TYPE_LABELS)])].map(value => ({ value, label: DOC_TYPE_LABELS[value] ?? value }))} />}
    </>
  );
}
