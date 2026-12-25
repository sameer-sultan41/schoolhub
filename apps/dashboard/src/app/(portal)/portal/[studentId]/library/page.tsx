import { Suspense } from "react";

import { PortalLibrary } from "@/features/portal/library/portal-library";

// The search term lives in the query string (`useSearchParams`), hence the `Suspense` boundary.
export default function PortalLibraryPage() {
  return (
    <Suspense>
      <PortalLibrary />
    </Suspense>
  );
}
