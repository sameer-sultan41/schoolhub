import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ReportsHome } from "@/features/inventory/reports/reports-home";

// The tab bar and sidebar hide this section from a viewer without `inventory.report.view`, and the
// API enforces.
export default function InventoryReportsPage() {
  return (
    <Container>
      <Suspense>
        <ReportsHome />
      </Suspense>
    </Container>
  );
}
