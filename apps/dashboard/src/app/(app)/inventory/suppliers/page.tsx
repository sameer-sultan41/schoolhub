import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { SuppliersTable } from "@/features/inventory/suppliers/suppliers-table";
import { SuppliersToolbar } from "@/features/inventory/suppliers/suppliers-toolbar";

// The tab bar and sidebar hide this section from a viewer without `inventory.supplier.view`, and
// the API enforces. The table reads the URL (`useSearchParams`), so it sits in a Suspense
// boundary: Next fails a production build for one without.
export default function SuppliersPage() {
  return (
    <>
      <Container>
        <SuppliersToolbar />
      </Container>
      <Container>
        <Suspense>
          <SuppliersTable />
        </Suspense>
      </Container>
    </>
  );
}
