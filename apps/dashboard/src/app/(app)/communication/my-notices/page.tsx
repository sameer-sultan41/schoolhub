import { Container } from "@/app/(app)/shell/partials/common/container";
import { MyNotices } from "@/features/communication/my-notices/my-notices";

// The tab bar and sidebar show this section to a holder of
// `communication.received-notice.view`; the API enforces it.
export default function CommunicationMyNoticesPage() {
  return (
    <Container>
      <MyNotices />
    </Container>
  );
}
