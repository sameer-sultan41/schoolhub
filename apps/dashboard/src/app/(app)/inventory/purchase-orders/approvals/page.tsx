import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { PurchaseApprovalsToolbar } from "@/features/inventory/purchase-orders/purchase-orders-toolbar";
import { PurchaseOrdersTable } from "@/features/inventory/purchase-orders/purchase-orders-table";

// The orders waiting for a decision, for holders of `inventory.purchase-order.approve`. The table
// reads the URL (`useSearchParams`), so it sits in a Suspense boundary.
export default function PurchaseApprovalsPage() {
  return (
    <>
      <Container>
        <PurchaseApprovalsToolbar />
      </Container>
      <Container>
        <Suspense>
          <PurchaseOrdersTable isApprovalQueue />
        </Suspense>
      </Container>
    </>
  );
}
