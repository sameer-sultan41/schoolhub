import { Container } from "@/app/(app)/shell/partials/common/container";
import { MyItems } from "@/features/inventory/my-items/my-items";
import { MyItemsToolbar } from "@/features/inventory/my-items/my-items-toolbar";

// Every staff role holds `inventory.custody.view`; the API lists only the caller's own assets.
export default function InventoryMyItemsPage() {
  return (
    <>
      <Container>
        <MyItemsToolbar />
      </Container>
      <Container>
        <MyItems />
      </Container>
    </>
  );
}
