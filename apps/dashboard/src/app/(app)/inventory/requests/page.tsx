import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { RequestsTable } from "@/features/inventory/stock-requests/requests-table";
import { RequestsToolbar } from "@/features/inventory/stock-requests/requests-toolbar";

// The sections hide this page from a viewer without its key, and the API enforces. The table reads
// the URL, so it sits in a Suspense boundary: Next fails a production build for one without.
export default function StockRequestsPage() {
  return (
    <>
      <Container>
        <RequestsToolbar />
      </Container>
      <Container>
        <Suspense>
          <RequestsTable />
        </Suspense>
      </Container>
    </>
  );
}
