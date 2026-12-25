import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { PurchaseOrderPage } from "@/features/inventory/purchase-orders/purchase-order-page";
import { isUuid } from "@/lib/helpers";

// A segment that isn't a UUID can't name an order, so it is a 404 here rather than a request the
// API would refuse. Keyed by its order, so one order's dialogs never carry over to another.
export default async function PurchaseOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  return (
    <Container>
      <Suspense>
        <PurchaseOrderPage key={id} orderId={id} />
      </Suspense>
    </Container>
  );
}
