import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { StockTable } from "@/features/inventory/stock/stock-table";
import { StockToolbar } from "@/features/inventory/stock/stock-toolbar";

// The tab bar and sidebar hide this section from a viewer without `inventory.stock-item.view`, and
// the API enforces. The table reads the URL (`useSearchParams`), so it sits in a Suspense
// boundary: Next fails a production build for one without.
export default function StockPage() {
  return (
    <>
      <Container>
        <StockToolbar />
      </Container>
      <Container>
        <Suspense>
          <StockTable />
        </Suspense>
      </Container>
    </>
  );
}
