import { Link, useParams } from "react-router-dom";
import { Empty, PageHeader } from "../components/ui";

/** Shown inside an organization when the address doesn't match any page. */
export function NotFoundPage() {
  const { orgId = "" } = useParams();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Page not found" />
      <Empty title="We couldn't find that page">
        <p className="max-w-md text-sm text-muted">The address may be mistyped, or the page may have moved. Press Ctrl+K to search for what you need.</p>
        <Link to={`/o/${orgId}`} className="mt-3 text-sm font-semibold text-notary underline">Go to the overview</Link>
      </Empty>
    </div>
  );
}
