import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { AdjustmentsTable } from "@/features/inventory/stock-adjustments/adjustments-table";
import { AdjustmentsToolbar } from "@/features/inventory/stock-adjustments/adjustments-toolbar";

// The sections hide this page from a viewer without its key, and the API enforces. The table reads
// the URL, so it sits in a Suspense boundary: Next fails a production build for one without.
export default function StockAdjustmentsPage() {
  return (
    <>
      <Container>
        <AdjustmentsToolbar />
      </Container>
      <Container>
        <Suspense>
          <AdjustmentsTable />
        </Suspense>
      </Container>
    </>
  );
}
