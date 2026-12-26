import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { AuditsTable } from "@/features/inventory/stock-audits/audits-table";
import { AuditsToolbar } from "@/features/inventory/stock-audits/audits-toolbar";

// The sections hide this page from a viewer without its key, and the API enforces. The table reads
// the URL, so it sits in a Suspense boundary: Next fails a production build for one without.
export default function StockCountsPage() {
  return (
    <>
      <Container>
        <AuditsToolbar />
      </Container>
      <Container>
        <Suspense>
          <AuditsTable />
        </Suspense>
      </Container>
    </>
  );
}
