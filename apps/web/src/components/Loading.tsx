/** A calm placeholder shown while a page loads: grey bars that shimmer, with the word "Loading" for screen readers. */
export function Loading() {
  return (
    <div role="status" aria-live="polite" className="space-y-3 py-1">
      <span className="sr-only">Loading…</span>
      <div className="skeleton h-4 w-1/3" />
      <div className="skeleton h-16 w-full" />
      <div className="skeleton h-16 w-full" />
    </div>
  );
}
