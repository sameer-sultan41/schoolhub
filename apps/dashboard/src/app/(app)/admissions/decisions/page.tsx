import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { DecisionsList } from "@/features/admissions/decisions/decisions-list";
import { DecisionsToolbar } from "@/features/admissions/decisions/decisions-toolbar";

// The tab bar and sidebar hide this section from a viewer without `admissions.decision.view`,
// and the API enforces.
export default function DecisionsPage() {
  return (
    <>
      <Container>
        <DecisionsToolbar />
      </Container>
      <Container>
        <Suspense>
          <DecisionsList />
        </Suspense>
      </Container>
    </>
  );
}
