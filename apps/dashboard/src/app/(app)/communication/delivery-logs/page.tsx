import { Suspense } from "react";

import { Container } from "@/app/(app)/shell/partials/common/container";
import { DeliveryDirectoryTable } from "@/features/communication/delivery/delivery-directory-table";

// The tab bar and sidebar show this section to a holder of `communication.delivery-log.view`;
// the API enforces it.
export default function CommunicationDeliveryLogsPage() {
  return (
    <Container>
      {/* The table reads its filters and the open sheet from the URL (`useSearchParams`). */}
      <Suspense>
        <DeliveryDirectoryTable />
      </Suspense>
    </Container>
  );
}
