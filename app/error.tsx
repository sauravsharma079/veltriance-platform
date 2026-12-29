"use client";
import { ProblemPage } from "@/components/Problem";

export default function RootError({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  return <ProblemPage error={error} retry={unstable_retry} home="/" />;
}
