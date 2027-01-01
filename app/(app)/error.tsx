"use client";
import { ProblemPage } from "@/components/Problem";

// Inside the app, so the menu stays and people can go somewhere else.
export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <ProblemPage error={error} retry={retry} home="/home" />;
}
