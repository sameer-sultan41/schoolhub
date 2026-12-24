import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { LopScreen } from "@/features/hr/lop/lop-screen";

// The tab bar and sidebar show this section to a holder of `hr.report.view`, and the API
// enforces. The screen reads the URL, so it sits in a Suspense boundary.
export default function HrLopPage() {
  return (
    <Container>
      <Suspense>
        <LopScreen />
      </Suspense>
    </Container>
  );
}
