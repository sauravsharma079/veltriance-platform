import Link from "next/link";
import { redirect } from "next/navigation";
import { BadgeCheck, FileSignature, Gavel, PackageCheck, ReceiptText, ShieldCheck } from "lucide-react";
import { BrandMark, BrandShape } from "@/components/BrandMark";
import { createClient } from "@/lib/supabase/server";
import { getCurrentSlug } from "@/lib/tenant";

const DOES = [
  { icon: BadgeCheck, title: "Requests and approvals", text: "Anyone asks in plain words. The right people approve, in the right order." },
  { icon: ShieldCheck, title: "Suppliers and risk", text: "New suppliers are checked and brought in while the request moves on." },
  { icon: Gavel, title: "Sourcing", text: "Quotes are asked for, compared side by side and awarded." },
  { icon: FileSignature, title: "Contracts", text: "Negotiated, signed and kept where the next buyer can find them." },
  { icon: PackageCheck, title: "Orders and deliveries", text: "Orders go out on approval and are tracked until they arrive." },
  { icon: ReceiptText, title: "Invoices", text: "Matched to the order and the delivery before anyone pays." },
];

/** The front door. Anyone signed in goes straight through, and a workspace's own address leads to its sign-in page. */
export default async function LandingPage() {
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (user) redirect("/home");
  if (await getCurrentSlug()) redirect("/login");
  return (
    <div className="flex min-h-screen flex-col bg-white">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-4 md:px-8">
        <p className="flex items-center gap-2.5 font-display text-lg font-semibold text-gray-900"><BrandMark className="size-8" />Ocriwa</p>
        <nav aria-label="Main" className="flex items-center gap-2 text-sm font-medium">
          <a href="mailto:info@veltriance.com?subject=Demo%20request" className="hidden rounded-lg px-3 py-2 text-gray-600 hover:text-gray-900 sm:block">Ask for a demo</a>
          <Link href="/login" className="rounded-lg border border-gray-300 px-4 py-2 text-gray-700 transition-colors hover:border-gray-400">Sign in</Link>
        </nav>
      </header>
      <main className="flex-1">
        <section className="relative overflow-hidden bg-brand-soft">
          <BrandShape className="absolute -right-[8%] -top-[30%] hidden w-[46%] text-brand-tint md:block" />
          <div className="relative mx-auto max-w-6xl px-5 py-16 md:px-8 md:py-28">
            <h1 className="max-w-2xl font-display text-4xl font-semibold leading-[1.1] tracking-tight text-gray-900 md:text-5xl">Every purchase, from request to payment.</h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-gray-600">Ocriwa takes what someone needs and carries it through supplier checks, quotes, contracts, orders and invoices. Agents do the chasing. People make the decisions.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/create-organization" className="rounded-lg bg-brand px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-brand-hover">Start a free trial</Link>
              <Link href="/login" className="rounded-lg border border-gray-300 bg-white px-6 py-3 text-sm font-semibold text-gray-700 transition-colors hover:border-gray-400">Sign in</Link>
            </div>
            <p className="mt-4 text-sm text-gray-600">14 days with every part included. No card needed.</p>
          </div>
        </section>
        <section aria-label="What Ocriwa does" className="mx-auto max-w-6xl px-5 py-14 md:px-8 md:py-20">
          <ul className="grid gap-x-10 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
            {DOES.map(({ icon: Icon, title, text }) => (
              <li key={title}>
                <Icon aria-hidden="true" className="size-6 text-brand" strokeWidth={1.75} />
                <h2 className="mt-3 text-base font-semibold text-gray-900">{title}</h2>
                <p className="mt-1 text-sm leading-relaxed text-gray-600">{text}</p>
              </li>
            ))}
          </ul>
        </section>
      </main>
      <footer className="border-t border-gray-200">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-x-6 gap-y-2 px-5 py-5 text-sm text-gray-500 md:px-8">
          <span>© {new Date().getFullYear()} Ocriwa</span>
          <span className="flex gap-5"><a href="https://veltriance.com/privacy" className="hover:text-gray-900">Privacy</a><a href="https://veltriance.com/terms" className="hover:text-gray-900">Terms</a><a href="mailto:info@veltriance.com" className="hover:text-gray-900">Contact</a></span>
        </div>
      </footer>
    </div>
  );
}
