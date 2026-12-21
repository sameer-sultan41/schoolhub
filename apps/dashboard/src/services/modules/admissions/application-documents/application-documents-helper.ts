import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import { ADMISSION_DOCUMENT_TYPES } from "./application-documents-constant";
import type { UploadDocumentValues } from "./application-documents.schema";
import type {
  AdmissionDocumentType,
  ApplicationDocumentQuery,
  AttachDocumentInput,
} from "./application-documents-type";

/** The applicant documents' pure helpers. */

export function toApplicationDocumentQueryParams(query: ApplicationDocumentQuery): QueryParams {
  return toAdmissionsQueryParams(query, {
    application: query.applicationId,
    document_type: query.documentType,
    verification_status: query.verificationStatus,
  });
}

function isDocumentType(value: string): value is AdmissionDocumentType {
  return (ADMISSION_DOCUMENT_TYPES as readonly string[]).includes(value);
}

/** The staff-upload form -> `POST /application-documents`; the schema has checked the type. */
export function buildAttachDocumentInput(
  applicationId: string,
  values: UploadDocumentValues,
): AttachDocumentInput {
  return {
    application_id: applicationId,
    document_type: isDocumentType(values.document_type) ? values.document_type : "other",
    title: values.title,
    file_id: values.file_id,
  };
}
