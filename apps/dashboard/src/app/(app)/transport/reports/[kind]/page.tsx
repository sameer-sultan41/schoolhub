import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { TransportReportsScreen } from "@/features/transport/reports/transport-reports-screen";
import { isTransportReportKind } from "@/services/modules/transport/reports/transport-reports-helper";

// An unknown report kind is a 404 here, not a request the API would refuse. The screen is keyed
// by its kind, so one report's run never carries over to another tab. It reads the URL, so it
// sits in a Suspense boundary.
export default async function TransportReportPage({
  params,
}: {
  params: Promise<{ kind: string }>;
}) {
  const { kind } = await params;
  if (!isTransportReportKind(kind)) notFound();

  return (
    <Container>
      <Suspense>
        <TransportReportsScreen key={kind} kind={kind} />
      </Suspense>
    </Container>
  );
}
