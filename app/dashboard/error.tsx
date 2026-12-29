"use client";
import { ProblemPage } from "@/components/Problem";

// Inside the dashboard, so the menu stays and people can go somewhere else.
export default function DashboardError({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  return <ProblemPage error={error} retry={unstable_retry} home="/dashboard" />;
}
