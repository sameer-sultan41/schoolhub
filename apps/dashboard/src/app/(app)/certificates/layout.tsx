import type { ReactNode } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleSectionNav } from "@/components/module-sections/module-section-nav";
import { CERTIFICATES_SECTIONS } from "@/features/certificates/certificates-sections";

// Every certificates section sits under the same tab bar, which shows only the sections the viewer
// may open (`certificates-sections.ts`).
export default function CertificatesLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Container>
        <ModuleSectionNav sections={CERTIFICATES_SECTIONS} namespace="certificates" />
      </Container>
      {children}
    </>
  );
}
