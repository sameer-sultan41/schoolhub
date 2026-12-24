import { Container } from "@/app/(app)/shell/partials/common/container";
import { LeavePoliciesSection } from "@/features/hr/config/leave-policies/leave-policies-section";

// The tab bar and sidebar show this section to the holders of the `hr.leave-policy.*` keys, and
// the API enforces.
export default function HrLeavePoliciesPage() {
  return (
    <Container>
      <LeavePoliciesSection />
    </Container>
  );
}
