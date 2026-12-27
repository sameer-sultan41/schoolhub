import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { SavedReportsScreen } from "@/features/reporting/saved/saved-reports-screen";

// The list reads the URL, so it sits in a Suspense boundary.
export default function SavedReportsPage() {
  return (
    <Container>
      <Suspense>
        <SavedReportsScreen />
      </Suspense>
    </Container>
  );
}
