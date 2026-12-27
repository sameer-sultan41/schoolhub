import { Container } from "@/app/(app)/shell/partials/common/container";
import { DesignationsSection } from "@/features/school/designations/designations-section";

// The tab bar and sidebar show this section to a holder of a designation write key; the API
// enforces.
export default function SchoolDesignationsPage() {
  return (
    <Container>
      <DesignationsSection />
    </Container>
  );
}
