import { Suspense } from "react";

import { Container } from "@/app/(app)/shell/partials/common/container";
import { InvitationsTable } from "@/features/students/invitations/invitations-table";
import { InvitationsToolbar } from "@/features/students/invitations/invitations-toolbar";

/** Parents to check and invite to the portal, a school at a time. */
export default function StudentInvitationsPage() {
  return (
    <Container>
      <InvitationsToolbar />
      {/* The table reads the URL (`useSearchParams`), so it gets a boundary. */}
      <Suspense>
        <InvitationsTable />
      </Suspense>
    </Container>
  );
}
