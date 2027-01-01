"use client";
import { ProblemPage } from "@/components/Problem";

export default function RootError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <ProblemPage error={error} retry={retry} home="/" />;
}
