import { Suspense } from "react";

import { ApprovalsScreen } from "@/features/certificates/approvals/approvals-screen";

// The queue reads the URL (`useSearchParams`), so it sits in a Suspense boundary: Next fails a
// production build for one without.
export default function CertificateApprovalsPage() {
  return (
    <Suspense>
      <ApprovalsScreen />
    </Suspense>
  );
}
