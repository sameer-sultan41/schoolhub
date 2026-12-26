import { Container } from "@/app/(app)/shell/partials/common/container";
import { CertificateSettingsForm } from "@/features/certificates/settings/certificate-settings-form";

// The tab bar shows this section to holders of `school.settings.view`; the sidebar also needs a
// `certificates.*` key. The API enforces the view key, and `school.settings.update` on a save.
export default function CertificateSettingsPage() {
  return (
    <Container>
      <CertificateSettingsForm />
    </Container>
  );
}
