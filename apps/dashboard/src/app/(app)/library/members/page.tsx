import { Container } from "@/app/(app)/shell/partials/common/container";
import { MembersSection } from "@/features/library/members/members-section";

// The tab bar and sidebar hide this section from a viewer without `library.member.view`, and the
// API enforces.
export default function LibraryMembersPage() {
  return (
    <Container>
      <MembersSection />
    </Container>
  );
}
