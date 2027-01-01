/** Shown the moment someone navigates, while the page's data is on its way. */
export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="max-w-6xl px-4 py-8 motion-safe:animate-pulse md:px-8">
      <div className="h-7 w-56 rounded bg-gray-200" />
      <div className="mt-3 h-4 w-72 max-w-full rounded bg-gray-200/70" />
      <div className="mt-8 h-64 rounded-xl bg-gray-200/60" />
    </div>
  );
}
