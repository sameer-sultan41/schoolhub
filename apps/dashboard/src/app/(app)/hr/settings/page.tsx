import { Container } from "@/app/(app)/shell/partials/common/container";
import { HrSettingsForm } from "@/features/hr/config/hr-settings/hr-settings-form";

// The tab bar and sidebar show this section to the holders of either settings key; the API
// enforces (`school.settings.view` reads, the leave year needs `school.settings.update`).
export default function HrSettingsPage() {
  return (
    <Container>
      <HrSettingsForm />
    </Container>
  );
}
