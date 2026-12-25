import { Container } from "@/app/(app)/shell/partials/common/container";
import { DeskSection } from "@/features/library/desk/desk-section";

// Shown with either desk key; each half needs its own keys, and the API enforces them.
export default function LibraryDeskPage() {
  return (
    <Container>
      <DeskSection />
    </Container>
  );
}
