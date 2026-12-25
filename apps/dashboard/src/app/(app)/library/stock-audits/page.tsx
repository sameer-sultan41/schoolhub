import { Container } from "@/app/(app)/shell/partials/common/container";
import { StockAuditsSection } from "@/features/library/stock-audits/stock-audits-section";

// The tab bar and sidebar hide this section from a viewer without `library.stock-audit.view`, and
// the API enforces.
export default function StockAuditsPage() {
  return (
    <Container>
      <StockAuditsSection />
    </Container>
  );
}
