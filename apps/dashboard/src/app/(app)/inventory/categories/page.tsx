import { Container } from "@/app/(app)/shell/partials/common/container";
import { CategoriesScreen } from "@/features/inventory/categories/categories-screen";

// The tab bar and sidebar show this section to a viewer holding `inventory.asset-category.view`,
// and the API enforces.
export default function AssetCategoriesPage() {
  return (
    <Container>
      <CategoriesScreen />
    </Container>
  );
}
