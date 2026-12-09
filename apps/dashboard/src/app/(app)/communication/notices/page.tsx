import { Suspense } from "react";

import { Container } from "@/app/(app)/shell/partials/common/container";
import { NoticeDirectoryTable } from "@/features/communication/notices/notice-directory-table";
import { NoticeToolbar } from "@/features/communication/notices/notice-toolbar";

// The tab bar and sidebar show this section to a holder of `communication.notice.view`; the API
// enforces every action.
export default function CommunicationNoticesPage() {
  return (
    <Container>
      <NoticeToolbar />
      {/* The table reads its filters and the open sheet from the URL (`useSearchParams`). */}
      <Suspense>
        <NoticeDirectoryTable />
      </Suspense>
    </Container>
  );
}
