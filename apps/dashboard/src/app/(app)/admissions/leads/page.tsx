import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { LeadsTable } from "@/features/admissions/leads/leads-table";
import { LeadsToolbar } from "@/features/admissions/leads/leads-toolbar";

// The tab bar and sidebar hide this section from a viewer without `admissions.lead.view`, and
// the API enforces. The table reads the URL (`useSearchParams`), so it sits in a Suspense
// boundary: Next fails a production build for one without.
export default function LeadsPage() {
  return (
    <>
      <Container>
        <LeadsToolbar />
      </Container>
      <Container>
        <Suspense>
          <LeadsTable />
        </Suspense>
      </Container>
    </>
  );
}
