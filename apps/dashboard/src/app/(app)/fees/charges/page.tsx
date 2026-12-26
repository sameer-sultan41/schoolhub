import { Suspense } from "react";

import { Container } from "@/app/(app)/shell/partials/common/container";
import { ChargesHome } from "@/features/fees/charges/charges-home";

// The list reads its filters from the URL, so it sits in a Suspense boundary.
export default function FeeChargesPage() {
  return (
    <Container>
      <Suspense>
        <ChargesHome />
      </Suspense>
    </Container>
  );
}
