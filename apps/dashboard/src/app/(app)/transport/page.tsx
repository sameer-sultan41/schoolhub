import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleLanding } from "@/components/module-sections/module-landing";
import { TRANSPORT_SECTIONS } from "@/features/transport/transport-sections";

// No page of its own: the client-side landing sends the viewer to their first permitted section.
export default function TransportPage() {
  return (
    <Container>
      <ModuleLanding sections={TRANSPORT_SECTIONS} />
    </Container>
  );
}
