import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ApplicationsTable } from "@/features/admissions/applications/applications-table";
import { ApplicationsToolbar } from "@/features/admissions/applications/applications-toolbar";

// The tab bar and sidebar hide this section from a viewer without `admissions.application.view`,
// and the API enforces. The table reads the URL (`useSearchParams`), so it sits in a Suspense
// boundary: Next fails a production build for one without.
export default function ApplicationsPage() {
  return (
    <>
      <Container>
        <ApplicationsToolbar />
      </Container>
      <Container>
        <Suspense>
          <ApplicationsTable />
        </Suspense>
      </Container>
    </>
  );
}
