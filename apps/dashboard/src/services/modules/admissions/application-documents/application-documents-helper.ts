import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import type { ApplicationDocumentQuery } from "./application-documents-type";

/** The applicant documents' pure helpers. */

export function toApplicationDocumentQueryParams(query: ApplicationDocumentQuery): QueryParams {
  return toAdmissionsQueryParams(query, {
    application: query.applicationId,
    document_type: query.documentType,
    verification_status: query.verificationStatus,
  });
}
