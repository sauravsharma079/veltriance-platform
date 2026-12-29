"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import CsvUploadModal from "@/components/CsvUploadModal";
import { secondary } from "@/components/FormParts";

export function UploadSuppliers() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} className={secondary}>Upload CSV</button>
      {open && (
        <CsvUploadModal
          config={{
            title: "Upload suppliers",
            description: "For suppliers you already work with: they're added as approved, without onboarding. Any that are already on file (same code, tax ID or name) are skipped.",
            endpoint: "/api/upload/suppliers", templateName: "veltriance_suppliers_template",
            headers: ["name", "code", "taxId", "category", "contactEmail", "contactName", "contactPhone", "city", "country", "tier", "paymentTerms"], requiredHeaders: ["name"],
            exampleRows: [["Example Supplies Ltd", "SUP-201", "AAACT2727Q", "IT Services", "orders@example.com", "Amit Verma", "+91-22-5550-0100", "Mumbai", "India", "Tier 1", "Net 30"]],
          }}
          onClose={() => setOpen(false)} onSuccess={() => { setOpen(false); router.refresh(); }}
        />
      )}
    </>
  );
}
