import type { ApiSchemas } from "@schoolhub/api-client";

export type StaffDocumentRecord = ApiSchemas["StaffDocument"];
export type StaffQualificationRecord = ApiSchemas["StaffQualification"];
export type StaffQualificationType = StaffQualificationRecord["qualification_type"];
export type StaffRecordStatus = StaffDocumentRecord["verification_status"];
export type StaffRecordDecision = Exclude<StaffRecordStatus, "pending">;

/** `POST /staff/{id}/documents`, with the API's own field names. */
export type StaffDocumentInput = Required<
  Pick<StaffDocumentRecord, "file_id" | "document_type" | "title" | "notes" | "expires_at">
>;

/** A qualification's create body; an edit sends the changed part of it. */
export type StaffQualificationInput = Required<
  Pick<
    StaffQualificationRecord,
    | "qualification_type"
    | "title"
    | "institution"
    | "field_of_study"
    | "year_awarded"
    | "grade"
    | "document_file_id"
  >
>;
