import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { SchedulesScreen } from "@/features/reporting/schedules/schedules-screen";

// The list reads the URL, so it sits in a Suspense boundary.
export default function ReportSchedulesPage() {
  return (
    <Container>
      <Suspense>
        <SchedulesScreen />
      </Suspense>
    </Container>
  );
}
