"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import CsvUploadModal from "@/components/CsvUploadModal";

export function UploadRequisitions() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} className="h-9 rounded-lg border border-gray-300 bg-white px-3.5 text-sm font-medium text-gray-700 transition-colors hover:border-gray-400">Upload CSV</button>
      {open && (
        <CsvUploadModal
          config={{
            title: "Bulk Upload Requisitions",
            description: "Import purchase requisitions from CSV. All start as DRAFT status.",
            endpoint: "/api/upload/requisitions",
            templateName: "veltriance_requisitions_template",
            headers: ["title", "category", "amount", "priority", "department", "justification", "supplier", "glAccount", "quantity", "deliveryLocation"],
            requiredHeaders: ["title", "amount"],
            exampleRows: [
              ["MacBook Pro 14-inch for Engineering", "IT Hardware", "142000", "HIGH", "Engineering", "Required for new hire", "Lenovo India", "6100", "1", "Ace HQ Bengaluru"],
              ["Adobe Creative Cloud 10 seats", "Software & Licenses", "180000", "MEDIUM", "Marketing", "Required for design team", "Adobe Systems", "6200", "1", ""],
              ["Ergonomic Chairs 20 units", "Facilities & Infra", "72000", "LOW", "HR", "New office setup", "", "6500", "20", ""],
            ],
          }}
          onClose={() => setOpen(false)}
          onSuccess={() => { setOpen(false); router.refresh(); }}
        />
      )}
    </>
  );
}
