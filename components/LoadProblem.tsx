"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { LOAD_PROBLEM, type LoadProblem as Problem } from "@/lib/request";

/** Says when part of the page couldn't be loaded, so a gap isn't mistaken for "there's nothing here". */
export function LoadProblem() {
  const path = usePathname();
  // Remembered with its page, so moving on clears it.
  const [seen, setSeen] = useState<{ what: Problem; path: string } | null>(null);
  useEffect(() => {
    const on = (e: Event) => setSeen({ what: (e as CustomEvent<Problem>).detail, path: window.location.pathname });
    window.addEventListener(LOAD_PROBLEM, on);
    return () => window.removeEventListener(LOAD_PROBLEM, on);
  }, []);
  if (!seen || seen.path !== path) return null;
  const out = seen.what === "signed-out";
  return (
    <div role="alert" className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-xl flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 shadow-lg print:hidden">
      <p className="min-w-0 flex-1 basis-60">{out ? "You've been signed out. Sign in again to carry on." : "Part of this page couldn't be loaded, so something may be missing."}</p>
      <button onClick={() => (out ? window.location.assign("/login") : window.location.reload())} className="font-medium underline">{out ? "Sign in" : "Reload"}</button>
      <button onClick={() => setSeen(null)} className="text-amber-900/80 hover:underline">Dismiss</button>
    </div>
  );
}

/** In place of a whole page or panel that failed to load. */
export function CouldntLoad({ what = "This page" }: { what?: string }) {
  return <div role="alert"><p className="text-sm font-medium text-gray-900">{what} couldn&apos;t be loaded</p><p className="mt-1 text-sm text-gray-600">Something went wrong on our side, or the connection dropped. <button onClick={() => window.location.reload()} className="font-medium text-brand underline">Try again</button></p></div>;
}
