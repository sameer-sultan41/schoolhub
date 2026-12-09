import { Suspense } from "react";

import { Container } from "@/app/(app)/shell/partials/common/container";
import { AnnouncementDirectoryTable } from "@/features/communication/announcements/announcement-directory-table";
import { AnnouncementToolbar } from "@/features/communication/announcements/announcement-toolbar";

// The tab bar and sidebar show this section to a holder of `communication.announcement.view`;
// the API enforces every action.
export default function CommunicationAnnouncementsPage() {
  return (
    <Container>
      <AnnouncementToolbar />
      {/* The table reads its filters and the open sheet from the URL (`useSearchParams`). */}
      <Suspense>
        <AnnouncementDirectoryTable />
      </Suspense>
    </Container>
  );
}
