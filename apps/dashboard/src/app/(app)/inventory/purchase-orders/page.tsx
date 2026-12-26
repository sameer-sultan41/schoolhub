import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { PurchaseOrdersTable } from "@/features/inventory/purchase-orders/purchase-orders-table";
import { PurchaseOrdersToolbar } from "@/features/inventory/purchase-orders/purchase-orders-toolbar";

// The tab bar and sidebar hide this section from a viewer without `inventory.purchase-order.view`,
// and the API enforces. The table reads the URL (`useSearchParams`), so it sits in a Suspense
// boundary: Next fails a production build for one without.
export default function PurchaseOrdersPage() {
  return (
    <>
      <Container>
        <PurchaseOrdersToolbar />
      </Container>
      <Container>
        <Suspense>
          <PurchaseOrdersTable />
        </Suspense>
      </Container>
    </>
  );
}
