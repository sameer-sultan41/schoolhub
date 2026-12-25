import { Container } from "@/app/(app)/shell/partials/common/container";
import { CatalogueSection } from "@/features/library/catalogue/catalogue-section";

// The tab bar and sidebar hide this section from a viewer without `library.book.view`, and the
// API enforces.
export default function CataloguePage() {
  return (
    <Container>
      <CatalogueSection />
    </Container>
  );
}
