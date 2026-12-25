import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleLanding } from "@/components/module-sections/module-landing";
import { LIBRARY_SECTIONS } from "@/features/library/library-sections";

// No page of its own: the client-side landing sends the viewer to their first permitted section.
export default function LibraryPage() {
  return (
    <Container>
      <ModuleLanding sections={LIBRARY_SECTIONS} />
    </Container>
  );
}
