import { Suspense } from "react";

import { DocumentsScreen } from "@/features/certificates/documents/documents-screen";

// The list reads the URL (`useSearchParams`), so it sits in a Suspense boundary: Next fails a
// production build for one without.
export default function CertificateDocumentsPage() {
  return (
    <Suspense>
      <DocumentsScreen />
    </Suspense>
  );
}
