import { Container } from "@/app/(app)/shell/partials/common/container";
import { CategoriesSection } from "@/features/library/categories/categories-section";

// The tab bar and sidebar hide this section from a viewer without `library.book.view`, and the
// API enforces.
export default function CategoriesPage() {
  return (
    <Container>
      <CategoriesSection />
    </Container>
  );
}
