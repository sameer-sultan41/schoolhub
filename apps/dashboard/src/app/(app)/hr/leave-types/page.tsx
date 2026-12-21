import { Container } from "@/app/(app)/shell/partials/common/container";
import { LeaveTypesSection } from "@/features/hr/config/leave-types/leave-types-section";

// The tab bar and sidebar show this section to the holders of the `hr.leave-type.*` keys, and
// the API enforces.
export default function HrLeaveTypesPage() {
  return (
    <Container>
      <LeaveTypesSection />
    </Container>
  );
}
