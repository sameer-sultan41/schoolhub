import type { ReactNode } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ModuleSectionNav } from "@/components/module-sections/module-section-nav";
import { INVENTORY_SECTIONS } from "@/features/inventory/inventory-sections";

// Every Inventory section sits under the same tab bar; the bar shows only the sections the
// viewer may open (see `inventory-sections.ts`).
export default function InventoryLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Container>
        <ModuleSectionNav sections={INVENTORY_SECTIONS} namespace="inventory" />
      </Container>
      {children}
    </>
  );
}
