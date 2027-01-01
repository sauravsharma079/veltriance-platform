"use client";

import { Err, textButton } from "@/components/FormParts";
import { useAction } from "@/components/useAction";

/** Shown while some suppliers have no risk rating, which happens when they were added without onboarding. */
export function RateSuppliers({ count }: { count: number }) {
  const { run, error, busy } = useAction();
  return (
    <div className="mt-4">
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-600">{count === 1 ? "1 supplier has no risk rating yet." : `${count} suppliers have no risk rating yet.`}<button type="button" disabled={busy} onClick={() => run("rate", { url: "/api/suppliers/rate" })} className={textButton}>{busy ? "Working…" : count === 1 ? "Rate it now" : "Rate them now"}</button></p>
      <Err>{error}</Err>
    </div>
  );
}
