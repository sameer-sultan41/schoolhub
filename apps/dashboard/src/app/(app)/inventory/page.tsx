import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleLanding } from "@/components/module-sections/module-landing";
import { INVENTORY_SECTIONS } from "@/features/inventory/inventory-sections";

// No page of its own: the client-side landing sends the viewer to their first permitted section.
export default function InventoryPage() {
  return (
    <Container>
      <ModuleLanding sections={INVENTORY_SECTIONS} />
    </Container>
  );
}
