"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Plus, Search } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { NotificationCenter } from "@/components/NotificationCenter";
import { createClient } from "@/lib/supabase/client";
import type { LicenseModuleKey } from "@/lib/license-catalog";
import { menuFor, type Role } from "@/lib/nav";

const within = (pathname: string, href: string) => pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`));

export function TopNav({ role, name, email, organizationName, modules, planName }: {
  role: Role; name: string; email: string; organizationName: string; modules: LicenseModuleKey[]; planName: string;
}) {
  const pathname = usePathname();
  const areas = menuFor(role, modules);
  const active = areas.find(a => a.pages.some(p => within(pathname, p.href))) ?? (pathname.startsWith("/dashboard/intake") ? areas.find(a => a.label === "Requests") : undefined);
  const tabs = active && active.pages.length > 1 ? active.pages : [];

  return (
    <header className="sticky top-0 z-40 shrink-0 print:hidden">
      <div className="border-b border-gray-200 bg-white text-gray-900">
        <div className="flex flex-wrap items-center gap-x-3 px-4 md:gap-x-5 md:px-8">
          <Link href="/dashboard" className="flex h-14 min-w-0 items-center gap-2.5 rounded outline-offset-2 focus-visible:outline-2 focus-visible:outline-brand">
            <BrandMark />
            <span className="max-w-24 truncate sm:max-w-40 font-display text-[15px] font-semibold" title={`${organizationName}, ${planName}`}>{organizationName}</span>
          </Link>

          <nav aria-label="Main" className="order-last flex w-full gap-5 overflow-x-auto md:order-none md:w-auto">
            {areas.map(a => {
              const on = a === active;
              return (
                <Link key={a.label} href={a.pages[0].href} aria-current={on ? "true" : undefined}
                  className={`flex h-10 shrink-0 items-center border-b-[3px] pt-[3px] font-display text-sm font-medium outline-offset-[-3px] transition-colors focus-visible:outline-2 focus-visible:outline-brand md:h-14 ${on ? "border-brand text-brand" : "border-transparent text-gray-600 hover:text-gray-900"}`}>
                  {a.label}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex h-14 items-center gap-1.5">
            <button onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }))} aria-label="Search (Command K)" title="Search (⌘K)"
              className="flex size-9 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900">
              <Search className="size-4.5" />
            </button>
            <NotificationCenter />
            <AccountMenu name={name} email={email} role={role} />
            {modules.includes("INTAKE_TO_PO") && (
              <Link href="/dashboard/intake" aria-label="New request" className="ml-1.5 flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3 text-sm font-semibold text-white transition-colors hover:bg-brand-hover">
                <Plus className="size-4" /><span className="hidden lg:inline">New request</span>
              </Link>
            )}
          </div>
        </div>
      </div>

      {tabs.length > 0 && (
        <nav aria-label={active!.label} className="flex h-11 gap-6 overflow-x-auto border-b border-gray-200 bg-white px-4 md:px-8">
          {tabs.map(p => {
            const on = within(pathname, p.href);
            return (
              <Link key={p.href} href={p.href} aria-current={on ? "page" : undefined}
                className={`flex shrink-0 items-center border-b-2 pt-0.5 font-display text-sm font-medium outline-offset-[-2px] transition-colors focus-visible:outline-2 focus-visible:outline-brand ${on ? "border-brand text-brand" : "border-transparent text-gray-500 hover:text-gray-900"}`}>
                {p.label}
              </Link>
            );
          })}
        </nav>
      )}
    </header>
  );
}

function AccountMenu({ name, email, role }: { name: string; email: string; role: Role }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);

  async function signOut() {
    await createClient().auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(v => !v)} aria-label="Your account" aria-expanded={open}
        className="flex size-9 items-center justify-center rounded-lg transition-colors hover:bg-gray-100">
        <span className="flex size-7 items-center justify-center rounded-full bg-brand-tint text-xs font-semibold text-brand">{name[0]?.toUpperCase()}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-64 overflow-hidden rounded-xl border border-gray-200 bg-white text-gray-900 shadow-xl">
          <div className="border-b border-gray-100 px-4 py-3">
            <p className="truncate text-sm font-medium">{name}</p>
            <p className="truncate text-xs text-gray-500">{email}</p>
            <p className="mt-1 text-xs text-gray-500">{role[0] + role.slice(1).toLowerCase()}</p>
          </div>
          <button onClick={signOut} className="flex w-full items-center gap-2.5 px-4 py-3 text-left text-sm text-gray-700 hover:bg-gray-50"><LogOut className="size-4" /> Sign out</button>
        </div>
      )}
    </div>
  );
}
