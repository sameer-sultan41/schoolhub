import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ApprovalsTable } from "@/features/hr/approvals/approvals-table";
import { ApprovalsToolbar } from "@/features/hr/approvals/approvals-toolbar";

// The tab bar and sidebar show this section to the holders of the decide and override keys, and
// the API enforces. The table reads the URL (`useSearchParams`), so it sits in a Suspense
// boundary.
export default function HrApprovalsPage() {
  return (
    <>
      <Container>
        <ApprovalsToolbar />
      </Container>
      <Container>
        <Suspense>
          <ApprovalsTable />
        </Suspense>
      </Container>
    </>
  );
}
