import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleLanding } from "@/components/module-sections/module-landing";
import { HR_SECTIONS } from "@/features/hr/hr-sections";

// No page of its own: the client-side landing sends the viewer to their first permitted section.
export default function HrPage() {
  return (
    <Container>
      <ModuleLanding sections={HR_SECTIONS} />
    </Container>
  );
}
