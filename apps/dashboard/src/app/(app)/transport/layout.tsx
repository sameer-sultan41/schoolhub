import type { ReactNode } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleSectionNav } from "@/components/module-sections/module-section-nav";
import { TRANSPORT_SECTIONS } from "@/features/transport/transport-sections";

// Every Transport section sits under the same tab bar; the bar shows only the sections the viewer
// may open (see `transport-sections.ts`).
export default function TransportLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Container>
        <ModuleSectionNav sections={TRANSPORT_SECTIONS} namespace="transport" />
      </Container>
      {children}
    </>
  );
}
