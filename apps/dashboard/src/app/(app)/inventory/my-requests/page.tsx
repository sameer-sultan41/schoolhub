import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { MyRequestsTable } from "@/features/inventory/stock-requests/my-requests-table";
import { MyRequestsToolbar } from "@/features/inventory/stock-requests/my-requests-toolbar";

// The sections hide this page from a viewer without its key, and the API enforces. The table reads
// the URL, so it sits in a Suspense boundary: Next fails a production build for one without.
export default function MyStockRequestsPage() {
  return (
    <>
      <Container>
        <MyRequestsToolbar />
      </Container>
      <Container>
        <Suspense>
          <MyRequestsTable />
        </Suspense>
      </Container>
    </>
  );
}
