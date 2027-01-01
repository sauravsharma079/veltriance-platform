import { Entrance } from "@/components/Entrance";
import { publicBaseUrl } from "@/lib/contracts";

export default function WorkspaceNotFound() {
  return (
    <Entrance>
        <h1 className="text-2xl font-semibold text-gray-900 mb-2">This workspace doesn&apos;t exist</h1>
        <p className="text-gray-500 text-sm mb-6">
          We couldn&apos;t find an Ocriwa workspace at this address. Everyone can sign in from the main page, and your email takes you to the right workspace.
        </p>
        {/* A full address: this page is shown on one that isn't any workspace's. */}
        <a href={`${publicBaseUrl()}/login`} className="inline-block bg-brand text-white text-sm font-medium px-5 py-2.5 rounded-lg hover:bg-brand-hover transition-colors">Go to sign in</a>
    </Entrance>
  );
}
