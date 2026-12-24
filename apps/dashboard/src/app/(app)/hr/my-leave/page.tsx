import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { MyLeavePage } from "@/features/hr/my-leave/my-leave-page";

// The tab bar and sidebar show this section to a holder of `hr.leave-request.create`, and the
// API enforces. The requests table reads the URL (`useSearchParams`), so it sits in a Suspense
// boundary.
export default function HrMyLeavePage() {
  return (
    <Container>
      <Suspense>
        <MyLeavePage />
      </Suspense>
    </Container>
  );
}
