import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { InterviewsList } from "@/features/admissions/interviews/interviews-list";
import { InterviewsToolbar } from "@/features/admissions/interviews/interviews-toolbar";

// The tab bar and sidebar hide this section from a viewer without `admissions.interview.view`,
// and the API enforces.
export default function InterviewsPage() {
  return (
    <>
      <Container>
        <InterviewsToolbar />
      </Container>
      <Container>
        <Suspense>
          <InterviewsList />
        </Suspense>
      </Container>
    </>
  );
}
