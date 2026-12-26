import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { AssetsTable } from "@/features/inventory/assets/assets-table";
import { AssetsToolbar } from "@/features/inventory/assets/assets-toolbar";

// The tab bar and sidebar hide this section from a viewer without `inventory.asset.view`, and
// the API enforces. The table reads the URL (`useSearchParams`), so it sits in a Suspense
// boundary: Next fails a production build for one without.
export default function AssetsPage() {
  return (
    <>
      <Container>
        <AssetsToolbar />
      </Container>
      <Container>
        <Suspense>
          <AssetsTable />
        </Suspense>
      </Container>
    </>
  );
}
