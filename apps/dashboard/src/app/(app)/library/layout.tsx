import type { ReactNode } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleSectionNav } from "@/components/module-sections/module-section-nav";
import { LIBRARY_SECTIONS } from "@/features/library/library-sections";

// Every Library section sits under the same tab bar; the bar shows only the sections the viewer
// may open (see `library-sections.ts`).
export default function LibraryLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Container>
        <ModuleSectionNav sections={LIBRARY_SECTIONS} namespace="library" />
      </Container>
      {children}
    </>
  );
}
