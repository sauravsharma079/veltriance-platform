import Link from "next/link";

export default function RequisitionNotFound() {
  return (
    <div className="max-w-xl px-4 py-12 md:px-8">
      <h1 className="text-xl font-semibold text-gray-900">You can&apos;t open this request</h1>
      <p className="mt-2 text-sm text-gray-600">It may have been removed, or it belongs to someone else. Requests are visible to the person who raised them, their approvers and the Procurement team.</p>
      <Link href="/dashboard/requisitions" className="mt-4 inline-block text-sm font-medium text-brand underline underline-offset-2">See your requisitions</Link>
    </div>
  );
}
