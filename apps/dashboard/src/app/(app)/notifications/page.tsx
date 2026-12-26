import { Container } from "@/app/(app)/shell/partials/common/container";
import { NotificationInbox } from "@/features/notifications/notification-inbox";

export default function NotificationsPage() {
  return (
    <Container>
      <NotificationInbox />
    </Container>
  );
}
