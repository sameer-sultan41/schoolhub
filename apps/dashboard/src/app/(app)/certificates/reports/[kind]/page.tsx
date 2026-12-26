import { Suspense } from "react";
import { notFound } from "next/navigation";

import { Container } from "@/app/(app)/shell/partials/common/container";
import { CertificateReportsScreen } from "@/features/certificates/reports/certificate-reports-screen";
import { isCertificateReportKind } from "@/services/modules/certificate-reports/certificate-reports-helper";

// Keyed by its kind, so one report's run never carries over to another tab. The screen reads the
// URL (`useSearchParams`), so it sits in a Suspense boundary.
export default async function CertificateReportPage({
  params,
}: {
  params: Promise<{ kind: string }>;
}) {
  const { kind } = await params;
  if (!isCertificateReportKind(kind)) notFound();

  return (
    <Container>
      <Suspense>
        <CertificateReportsScreen key={kind} kind={kind} />
      </Suspense>
    </Container>
  );
}
