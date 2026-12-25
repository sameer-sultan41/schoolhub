import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleLanding } from "@/components/module-sections/module-landing";
import { CERTIFICATES_SECTIONS } from "@/features/certificates/certificates-sections";

// No page of its own: the client-side landing sends the viewer to their first permitted section.
export default function CertificatesPage() {
  return (
    <Container>
      <ModuleLanding sections={CERTIFICATES_SECTIONS} />
    </Container>
  );
}
