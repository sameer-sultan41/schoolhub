import { Container } from "@/app/(app)/shell/partials/common/container";
import { FinesSection } from "@/features/library/fines/fines-section";

// The tab bar and sidebar hide this section from a viewer without `library.fine.view`, and the API
// enforces.
export default function LibraryFinesPage() {
  return (
    <Container>
      <FinesSection />
    </Container>
  );
}
