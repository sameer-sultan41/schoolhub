import { Container } from "@/app/(app)/shell/partials/common/container";
import { BalancesSection } from "@/features/hr/config/balances/balances-section";

// The `hr.year-close` notice links here. The tab bar and sidebar show it to the holders of
// `hr.leave-balance.update`, and the API enforces.
export default function HrBalancesPage() {
  return (
    <Container>
      <BalancesSection />
    </Container>
  );
}
