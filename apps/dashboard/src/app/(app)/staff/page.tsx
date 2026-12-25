import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { StaffCertificatesExtension } from "@/features/certificates/profile/staff-certificates-extension";
import { StaffHistoryExtension } from "@/features/hr/staff-history/staff-history-extension";
import { StaffDirectoryTable } from "@/features/staff/staff-directory-table";
import { StaffToolbar } from "@/features/staff/staff-toolbar";

// No page-level authorization check of its own — same as every route in this app,
// /dashboard included. Session presence is enforced app-wide by the routing-only guard
// in apps/dashboard/src/proxy.ts (see apps/dashboard/AGENTS.md's routing table), not
// per-page. (/dashboard/page.tsx's own comment claims proxy.ts "doesn't exist yet" —
// it already does, and already covers this route too; that comment predates proxy.ts
// and is stale, but fixing it is outside this task's three files.)
//
// This stays a plain server component: `StaffToolbar` is the one part of this route
// that needs client-side data (the two live stats), so only it is `"use client"` — the
// same thin-route/client-content split `dashboard/page.tsx` already uses for
// `DashboardPageContent`. The page title ("Staff") is not passed explicitly; it
// resolves automatically from `menu-config.ts`'s "Staff" entry, same as every other
// route's `ToolbarHeading` in this app.
export default function StaffPage() {
  return (
    <>
      <Container>
        <StaffToolbar />
      </Container>
      <Container>
        {/* The table reads the URL (`useSearchParams`); Next asks for a Suspense boundary
            around that so the route never depends on the layout opting out of prerendering. */}
        <Suspense>
          {/* The detail sheet's History and Certificates tabs come from their own modules, plugged
              in here so the staff feature imports nothing from them. */}
          <StaffHistoryExtension>
            <StaffCertificatesExtension>
              <StaffDirectoryTable />
            </StaffCertificatesExtension>
          </StaffHistoryExtension>
        </Suspense>
      </Container>
    </>
  );
}
