import { Container } from "@/app/(app)/shell/partials/common/container";
import { InventorySettingsForm } from "@/features/inventory/settings/inventory-settings-form";

// The tab bar and sidebar show this section to a viewer holding `inventory.setting.view`, and the
// API enforces (`.view` reads, `.update` writes).
export default function InventorySettingsPage() {
  return (
    <Container>
      <InventorySettingsForm />
    </Container>
  );
}
