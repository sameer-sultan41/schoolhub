import type { ReactNode } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleSectionNav } from "@/components/module-sections/module-section-nav";
import { ADMISSIONS_SECTIONS } from "@/features/admissions/admissions-sections";

// Every Admissions section sits under the same tab bar; the bar shows only the sections the
// viewer may open (see `admissions-sections.ts`).
export default function AdmissionsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Container>
        <ModuleSectionNav sections={ADMISSIONS_SECTIONS} namespace="admissions" />
      </Container>
      {children}
    </>
  );
}
