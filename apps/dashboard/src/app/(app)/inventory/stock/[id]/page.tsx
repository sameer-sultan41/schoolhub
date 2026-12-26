import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { StockItemPage } from "@/features/inventory/stock/stock-item-page";
import { isUuid } from "@/lib/helpers";

// A segment that isn't a UUID can't name an item, so it is a 404 here rather than a request the
// API would refuse. Keyed by its item, so one item's dialogs never carry over to another.
export default async function StockItemDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  return (
    <Container>
      <Suspense>
        <StockItemPage key={id} itemId={id} />
      </Suspense>
    </Container>
  );
}
