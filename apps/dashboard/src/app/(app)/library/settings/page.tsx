import { Container } from "@/app/(app)/shell/partials/common/container";
import { LibrarySettingsForm } from "@/features/library/settings/library-settings-form";

// The tab bar and sidebar hide this section from a viewer without `library.settings.view`, and the
// API enforces.
export default function LibrarySettingsPage() {
  return (
    <Container>
      <LibrarySettingsForm />
    </Container>
  );
}
