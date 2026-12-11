import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { EnquiriesTable } from "@/features/admissions/enquiries/enquiries-table";
import { EnquiriesToolbar } from "@/features/admissions/enquiries/enquiries-toolbar";

// The tab bar and sidebar hide this section from a viewer without `admissions.enquiry.view`,
// and the API enforces. The table reads the URL (`useSearchParams`), so it sits in a Suspense
// boundary: Next fails a production build for one without.
export default function EnquiriesPage() {
  return (
    <>
      <Container>
        <EnquiriesToolbar />
      </Container>
      <Container>
        <Suspense>
          <EnquiriesTable />
        </Suspense>
      </Container>
    </>
  );
}
