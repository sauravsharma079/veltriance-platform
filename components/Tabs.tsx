import Link from "next/link";

/** The parts of one page, each with its own address. */
export function Tabs({ label, tabs }: { label: string; tabs: { label: string; href: string; on: boolean; count?: number }[] }) {
  return (
    <nav aria-label={label} className="-mx-4 flex gap-1 overflow-x-auto px-4 md:mx-0 md:px-0">
      {tabs.map(t => <Link key={t.label} href={t.href} aria-current={t.on ? "page" : undefined} className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm transition-colors ${t.on ? "bg-brand-tint font-medium text-brand" : "text-gray-600 hover:bg-gray-200/60"}`}>{t.label}{!!t.count && <span className={t.on ? "text-brand" : "text-gray-500"}>{t.count}</span>}</Link>)}
    </nav>
  );
}
