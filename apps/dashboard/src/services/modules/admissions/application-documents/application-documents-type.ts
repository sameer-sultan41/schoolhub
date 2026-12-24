import type { ApiSchemas } from "@schoolhub/api-client";

import type { AdmissionsListQuery } from "@/services/shared/admissions";

/** The generated wire shapes (ADR-0017). */
export type ApplicationDocumentRecord = ApiSchemas["ApplicationDocument"];
export type AdmissionDocumentType = ApiSchemas["DocumentTypeEnum"];
export type DocumentVerificationStatus = ApiSchemas["VerificationStatusEnum"];
/** `POST /application-documents`: an uploaded `admissions.application-document` file, attached. */
export type AttachDocumentInput = ApiSchemas["AttachDocument"];
export type RejectDocumentInput = ApiSchemas["RejectDocument"];
export type DocumentDownload = ApiSchemas["AttachmentDownload"];

/** `GET /application-documents` filters. */
export interface ApplicationDocumentQuery extends AdmissionsListQuery {
  applicationId?: string;
  documentType?: AdmissionDocumentType;
  verificationStatus?: DocumentVerificationStatus;
}
