import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { InsightsHome } from "@/features/inventory/insights/insights-home";

// The tab bar and sidebar hide this section from a viewer without `inventory.insight.view`, and the
// API enforces. Each panel hides itself when its `ai.*` flag is off for the school.
export default function InventoryInsightsPage() {
  return (
    <Container>
      <Suspense>
        <InsightsHome />
      </Suspense>
    </Container>
  );
}
