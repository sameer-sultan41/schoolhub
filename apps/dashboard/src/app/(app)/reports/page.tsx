import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ReportCatalogScreen } from "@/features/reporting/catalog/report-catalog-screen";

// The screen reads its search from the URL, so it sits in a Suspense boundary.
export default function ReportsPage() {
  return (
    <Container>
      <Suspense>
        <ReportCatalogScreen />
      </Suspense>
    </Container>
  );
}
