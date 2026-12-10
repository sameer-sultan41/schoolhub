import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleLanding } from "@/components/module-sections/module-landing";
import { ADMISSIONS_SECTIONS } from "@/features/admissions/admissions-sections";

// No page of its own: the client-side landing sends the viewer to their first permitted section.
export default function AdmissionsPage() {
  return (
    <Container>
      <ModuleLanding sections={ADMISSIONS_SECTIONS} />
    </Container>
  );
}
