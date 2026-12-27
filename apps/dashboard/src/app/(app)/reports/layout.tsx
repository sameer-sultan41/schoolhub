import type { ReactNode } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleSectionNav } from "@/components/module-sections/module-section-nav";
import { REPORTING_SECTIONS } from "@/features/reporting/reporting-sections";

// Every Reports page sits under the same tab bar; on a report's own page it leads back to the
// catalog.
export default function ReportsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Container>
        <ModuleSectionNav sections={REPORTING_SECTIONS} namespace="reporting" />
      </Container>
      {children}
    </>
  );
}
