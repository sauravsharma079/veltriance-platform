import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg px-4 py-20 md:px-8">
      <h1 className="text-2xl font-semibold text-gray-900">There&apos;s nothing here</h1>
      <p className="mt-2 text-sm text-gray-600">The page may have been removed, the address may be wrong, or you may not have access to it.</p>
      <Link href="/dashboard" className="mt-6 inline-block text-sm font-medium text-brand underline">Go to the start page</Link>
    </div>
  );
}
