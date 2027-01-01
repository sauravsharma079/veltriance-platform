import type { Metadata } from "next";
import { PublicAnswers } from "@/components/risk/PublicAnswers";

export const metadata: Metadata = { title: "Questions for suppliers", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Where a supplier answers a workspace's risk questions. The link is the key, so nobody signs in. */
export default async function AssessPage({ params }: { params: Promise<{ token: string }> }) { return <PublicAnswers token={(await params).token} />; }
