import { Suspense } from "react";

import { Container } from "@/app/(app)/shell/partials/common/container";
import { RegistryScreen } from "@/features/certificates/registry/registry-screen";

// The registry reads the URL (`useSearchParams`), so it sits in a Suspense boundary: Next fails a
// production build for one without.
export default function CertificateRegistryPage() {
  return (
    <Container>
      <Suspense>
        <RegistryScreen />
      </Suspense>
    </Container>
  );
}
