import { Container } from "@/app/(app)/shell/partials/common/container";
import { PreferenceMatrix } from "@/features/communication/preferences/preference-matrix";

// Every tenant role holds `communication.notification-preference.update`; the matrix is the
// viewer's own, as on `/portal/settings`.
export default function CommunicationPreferencesPage() {
  return (
    <Container>
      <PreferenceMatrix />
    </Container>
  );
}
