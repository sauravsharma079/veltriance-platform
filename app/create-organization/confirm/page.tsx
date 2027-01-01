import type { Metadata } from "next";
import Link from "next/link";
import { Entrance } from "@/components/Entrance";
import { OpenWorkspace } from "@/components/OpenWorkspace";
import { readSignup } from "@/lib/workspace-signup";

// The address holds a one-time token, so it must not be passed on to other sites or kept by search engines.
export const metadata: Metadata = { title: "Open your workspace", referrer: "no-referrer", robots: { index: false } };

/** Only shows what the link is for. Mail scanners open links too, so nothing is created until a password is sent. */
export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const q = await searchParams, token = typeof q.token === "string" ? q.token : "", s = await readSignup(token);
  return (
    <Entrance>
      {s ? <OpenWorkspace token={token} company={s.companyName} email={s.email} /> : (
        <>
          <h1 className="text-2xl font-semibold text-gray-900">This link has expired</h1>
          <p className="mt-2 text-sm leading-relaxed text-gray-600">Each link works once, for 24 hours. If you&apos;ve already opened your workspace, sign in. Otherwise start again and we&apos;ll send a new link.</p>
          <p className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium text-brand"><Link href="/login" className="hover:underline">Sign in</Link><Link href="/create-organization" className="hover:underline">Start again</Link></p>
        </>
      )}
    </Entrance>
  );
}
