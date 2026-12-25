import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { LibraryReportsScreen } from "@/features/library/reports/library-reports-screen";

// The tab bar and sidebar hide this section from a viewer with neither report key, and the API
// enforces. The filters live in the URL, so the screen sits in a Suspense boundary.
export default function LibraryReportsPage() {
  return (
    <Container>
      <Suspense>
        <LibraryReportsScreen />
      </Suspense>
    </Container>
  );
}
