import type { ReactNode } from "react";
import Link from "next/link";
import { initials } from "@/lib/supplier-profile";

// The pieces the supplier list and a supplier's own page are both built from.

export const box = "rounded-xl border border-gray-200 bg-white";
/** A company's letters, so a long list can be scanned by shape as well as by name. */
export const Monogram = ({ name, large }: { name: string; large?: boolean }) => <span aria-hidden="true" className={`flex shrink-0 select-none items-center justify-center rounded-lg bg-brand-tint font-display font-semibold text-brand ${large ? "size-14 text-xl" : "size-9 text-xs"}`}>{initials(name)}</span>;

export type KeyFigure = { label: string; value: string; note?: ReactNode; href?: string; /** Needs someone. */ warn?: boolean };
const WIDE: Record<number, string> = { 1: "lg:grid-cols-1", 2: "lg:grid-cols-2", 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5" };
export function KeyFigures({ figures, label }: { figures: KeyFigure[]; label: string }) {
  return (
    <dl aria-label={label} className={`grid grid-cols-2 gap-px overflow-hidden ${box} !bg-gray-200 ${WIDE[figures.length] ?? "lg:grid-cols-5"}`}>
      {figures.map((f, i) => (
        <div key={f.label} className={`relative min-w-0 bg-white px-5 py-4 transition-colors has-[a:hover]:bg-brand-soft ${figures.length % 2 && i === figures.length - 1 ? "col-span-2 lg:col-span-1" : ""}`}>
          <dt className="text-sm text-gray-600">{f.href ? <Link href={f.href} className="outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand">{f.label}</Link> : f.label}</dt>
          <dd className="mt-1 break-words font-display text-2xl font-semibold tracking-tight text-gray-900">{f.value}</dd>
          {f.note && <dd className={`mt-1 text-xs ${f.warn ? "font-medium text-amber-800" : "text-gray-500"}`}>{f.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function Card({ title, note, action, children, className = "" }: { title: string; note?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 p-5 ${box} ${className}`}>
      <div className="flex items-baseline justify-between gap-4"><h2 className="text-base font-semibold text-gray-900">{title}</h2>{action}</div>
      {note && <p className="mt-0.5 text-sm text-gray-600">{note}</p>}
      {children}
    </section>
  );
}
export const CardLink = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className="shrink-0 text-sm font-medium text-brand underline-offset-2 hover:underline">{children}</Link>;

export type BarRow = { name: string; value: string; /** 0 to 100, against the longest. */ pct: number; href?: string; colour?: string; note?: string };
export function Bars({ rows }: { rows: BarRow[] }) {
  return (
    <ul className="mt-4 space-y-3.5">
      {rows.map(r => (
        <li key={r.name} className="text-sm">
          <span className="flex justify-between gap-4"><span className="min-w-0 truncate text-gray-700">{r.href ? <Link href={r.href} className="hover:text-brand hover:underline">{r.name}</Link> : r.name}</span><span className="shrink-0 font-medium text-gray-900">{r.value}{r.note && <span className="ml-1.5 font-normal text-gray-500">{r.note}</span>}</span></span>
          <span aria-hidden="true" className="mt-1.5 block h-2 rounded-r bg-gray-100">{r.pct > 0 && <span className={`block h-full rounded-r ${r.colour ?? "bg-ordered"}`} style={{ width: `${Math.min(100, Math.max(1.5, r.pct))}%` }} />}</span>
        </li>
      ))}
    </ul>
  );
}

/** Facts with their names, in groups. What isn't known is said, so it can be filled in. */
export function FieldGroup({ title, rows, children }: { title: string; rows: [string, ReactNode][]; children?: ReactNode }) {
  return (
    <section className={`p-5 ${box}`}>
      <h2 className="text-base font-semibold text-gray-900">{title}</h2>
      <dl className="mt-3 divide-y divide-gray-100">{rows.map(([k, v]) => <div key={k} className="grid gap-x-6 gap-y-0.5 py-2.5 text-sm sm:grid-cols-[11rem_minmax(0,1fr)]"><dt className="text-gray-500">{k}</dt><dd className="min-w-0 break-words text-gray-900">{v || <span className="text-gray-400">Not given</span>}</dd></div>)}</dl>
      {children}
    </section>
  );
}
