import type { ReactNode } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleSectionNav } from "@/components/module-sections/module-section-nav";
import { HR_SECTIONS } from "@/features/hr/hr-sections";

// Every HR section sits under the same tab bar; the bar shows only the sections the viewer may
// open (see `hr-sections.ts`).
export default function HrLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Container>
        <ModuleSectionNav sections={HR_SECTIONS} namespace="hr" />
      </Container>
      {children}
    </>
  );
}
