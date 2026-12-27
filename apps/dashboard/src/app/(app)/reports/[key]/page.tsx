import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ReportRunnerScreen } from "@/features/reporting/run/report-runner-screen";

// The screen is keyed by the report, so one report's filters and rows never carry over to
// another. An unknown key is the API's 404. It reads the URL, so it sits in a Suspense boundary.
export default async function ReportPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;

  return (
    <Container>
      <Suspense>
        <ReportRunnerScreen key={key} reportKey={key} />
      </Suspense>
    </Container>
  );
}
