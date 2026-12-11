import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { CampaignsTable } from "@/features/admissions/campaigns/campaigns-table";
import { CampaignsToolbar } from "@/features/admissions/campaigns/campaigns-toolbar";

// The tab bar and sidebar hide this section from a viewer without `admissions.campaign.view`,
// and the API enforces. The table reads the URL (`useSearchParams`), so it sits in a Suspense
// boundary: Next fails a production build for one without.
export default function CampaignsPage() {
  return (
    <>
      <Container>
        <CampaignsToolbar />
      </Container>
      <Container>
        <Suspense>
          <CampaignsTable />
        </Suspense>
      </Container>
    </>
  );
}
