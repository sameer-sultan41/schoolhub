import { Container } from "@/app/(app)/shell/partials/common/container";
import { CertificateSettingsForm } from "@/features/certificates/settings/certificate-settings-form";

// The tab bar and sidebar show this section to holders of `school.settings.view`; the API
// enforces it, and `school.settings.update` on a save.
export default function CertificateSettingsPage() {
  return (
    <Container>
      <CertificateSettingsForm />
    </Container>
  );
}
