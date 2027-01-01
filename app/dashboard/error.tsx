"use client";
import { ProblemPage } from "@/components/Problem";

// Inside the dashboard, so the menu stays and people can go somewhere else.
export default function DashboardError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <ProblemPage error={error} retry={retry} home="/dashboard" />;
}
