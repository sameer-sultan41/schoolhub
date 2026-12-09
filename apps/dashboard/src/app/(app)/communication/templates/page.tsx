import { Suspense } from "react";

import { Container } from "@/app/(app)/shell/partials/common/container";
import { TemplateCatalog } from "@/features/communication/templates/template-catalog";

// The tab bar and sidebar show this section to a holder of `communication.template.view`; the
// API enforces every action.
export default function CommunicationTemplatesPage() {
  return (
    <Container>
      {/* The catalog reads its filters from the URL (`useSearchParams`). */}
      <Suspense>
        <TemplateCatalog />
      </Suspense>
    </Container>
  );
}
