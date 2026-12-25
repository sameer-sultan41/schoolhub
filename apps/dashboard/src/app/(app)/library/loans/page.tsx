import { Container } from "@/app/(app)/shell/partials/common/container";
import { LoansSection } from "@/features/library/loans/loans-section";

// The tab bar and sidebar hide this section from a viewer without `library.member.view`, and the
// API returns only the viewer's own loans without it.
export default function LibraryLoansPage() {
  return (
    <Container>
      <LoansSection />
    </Container>
  );
}
