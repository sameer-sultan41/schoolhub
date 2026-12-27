import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { DeliveryPage } from "@/features/reporting/deliveries/delivery-page";
import { isUuid } from "@/lib/helpers";

// The API's notices link here, so the path cannot change. A segment that isn't a UUID can't name a
// delivery, so it is a 404 here rather than a request the API would refuse.
export default async function ReportDeliveryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  return (
    <Container>
      <Suspense>
        <DeliveryPage key={id} deliveryId={id} />
      </Suspense>
    </Container>
  );
}
