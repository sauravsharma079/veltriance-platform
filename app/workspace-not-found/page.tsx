import { Entrance } from "@/components/Entrance";
import Link from "next/link";

export default function WorkspaceNotFound() {
  return (
    <Entrance>
        <h1 className="text-2xl font-semibold text-gray-900 mb-2">This workspace doesn&apos;t exist</h1>
        <p className="text-gray-500 text-sm mb-6">
          We couldn&apos;t find an Ocriwa workspace at this address. Double-check the link you were given, or create a new workspace for your company.
        </p>
        <Link
          href={`${process.env.NODE_ENV === "production" ? "https" : "http"}://${process.env.NEXT_PUBLIC_ROOT_DOMAIN || "localhost:3000"}/create-organization`}
          className="inline-block bg-brand text-white text-sm font-medium px-5 py-2.5 rounded-lg hover:bg-brand-hover transition-colors"
        >
          Create a workspace
        </Link>
    </Entrance>
  );
}
