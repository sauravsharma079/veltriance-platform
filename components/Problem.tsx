"use client";

import { useEffect } from "react";
import { primary, secondary } from "@/components/FormParts";

/** Shown in place of a page that broke. The reference matches the entry in the server log. */
export function ProblemPage({ error, retry, home }: { error: Error & { digest?: string }; retry: () => void; home: string }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="mx-auto max-w-lg px-4 py-20 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">This page couldn&apos;t be shown</h1>
      <p className="mt-2 text-sm text-gray-600">Something went wrong on our side. Try again, and if it keeps happening, tell your Admin{error.digest ? " and give them the reference below" : ""}.</p>
      <div className="mt-6 flex flex-wrap gap-2.5"><button onClick={retry} className={primary}>Try again</button><a href={home} className={`inline-flex items-center ${secondary}`}>Go to the start page</a></div>
      {error.digest && <p className="mt-6 text-xs text-gray-500">Reference {error.digest}</p>}
    </div>
  );
}
