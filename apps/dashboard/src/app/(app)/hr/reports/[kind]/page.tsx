import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { HrReportsScreen } from "@/features/hr/reports/hr-reports-screen";
import { isHrReportKind } from "@/services/modules/hr-reports/hr-reports-helper";

// An unknown report kind is a 404 here, not a request the API would refuse. The screen is keyed
// by its kind, so one report's run never carries over to another tab. It reads the URL, so it
// sits in a Suspense boundary.
export default async function HrReportPage({ params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!isHrReportKind(kind)) notFound();

  return (
    <Container>
      <Suspense>
        <HrReportsScreen key={kind} kind={kind} />
      </Suspense>
    </Container>
  );
}
