import { Suspense } from "react";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { TemplatesTable } from "@/features/certificates/templates/templates-table";
import { TemplatesToolbar } from "@/features/certificates/templates/templates-toolbar";

// The table reads the URL (`useSearchParams`), so it sits in a Suspense boundary: Next fails a
// production build for one without.
export default function CertificateTemplatesPage() {
  return (
    <>
      <Container>
        <TemplatesToolbar />
      </Container>
      <Container>
        <Suspense>
          <TemplatesTable />
        </Suspense>
      </Container>
    </>
  );
}
