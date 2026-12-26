import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { MaintenanceTable } from "@/features/inventory/maintenance/maintenance-table";
import { MaintenanceToolbar } from "@/features/inventory/maintenance/maintenance-toolbar";

// The tab bar and sidebar hide this section from a viewer without `inventory.maintenance.view`,
// and the API enforces. The table reads the URL, so it sits in a Suspense boundary.
export default function InventoryMaintenancePage() {
  return (
    <>
      <Container>
        <MaintenanceToolbar />
      </Container>
      <Container>
        <Suspense>
          <MaintenanceTable />
        </Suspense>
      </Container>
    </>
  );
}
