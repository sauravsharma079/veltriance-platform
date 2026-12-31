import type { ReactNode } from "react";
import { BrandMark } from "@/components/BrandMark";

/** The frame around every page seen before signing in: who we are on one side, one thing to do on the other. */
export function Entrance({ children, name, wide }: { children: ReactNode; /** The customer's workspace, when the address says which. */ name?: string; wide?: boolean }) {
  return (
    <div className="flex min-h-screen flex-col bg-white lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="relative overflow-hidden bg-ink px-6 py-5 text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
        <svg viewBox="0 0 32 32" aria-hidden="true" className="absolute -right-[30%] top-[4%] hidden w-[92%] lg:block">
          <path d="M25 13.5 A10 10 0 1 1 19.5 6.6 M11 15.5 L15.5 20 L26 7.5" fill="none" stroke="var(--color-brand-deep)" strokeWidth="2.6" />
        </svg>
        <p className="relative flex items-center gap-2.5 font-display text-lg font-semibold"><BrandMark className="size-8" />Ocriwa</p>
        <div className="relative hidden lg:block">
          <p className="max-w-md font-display text-4xl font-semibold leading-[1.12] tracking-tight">Every purchase, from request to payment.</p>
          {name && <p className="mt-5 text-base text-white/75">{name}</p>}
        </div>
      </aside>
      <main className="flex flex-1 items-start justify-center px-5 py-10 sm:py-14 lg:items-center">
        <div className={`w-full ${wide ? "max-w-lg" : "max-w-sm"}`}>
          {name && <p className="mb-6 text-sm font-medium text-gray-500 lg:hidden">{name}</p>}
          {children}
        </div>
      </main>
    </div>
  );
}
