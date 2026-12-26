import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleLanding } from "@/components/module-sections/module-landing";
import { CERTIFICATE_REPORT_SECTIONS } from "@/features/certificates/reports/certificate-report-sections";

// Each report has its own key, so there is no default for everyone: the client-side landing picks
// the first one the viewer may open.
export default function CertificateReportsPage() {
  return (
    <Container>
      <ModuleLanding sections={CERTIFICATE_REPORT_SECTIONS} />
    </Container>
  );
}
