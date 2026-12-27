import type { StaffQualificationType, StaffRecordStatus } from "./staff-records-type";

/** The staff-records module's constants: a staff member's documents and qualifications. */

export const STAFF_RECORDS_QUERY_MODULE = "staff-records";
export const STAFF_DOCUMENTS_RESOURCE = "documents";
export const STAFF_QUALIFICATIONS_RESOURCE = "qualifications";

/** One person's records come in a single page. */
export const STAFF_RECORDS_PAGE_SIZE = 100;

/** Upload purposes (`apps/staff_management/uploads.py`); both take what `AttachmentUploader` does. */
export const STAFF_DOCUMENT_PURPOSE = "staff.document";
export const STAFF_QUALIFICATION_PURPOSE = "staff.qualification";

/** The document types every school has (`DEFAULT_DOCUMENT_TYPES`). */
export const STAFF_DOCUMENT_TYPES = [
  "contract",
  "national_id",
  "resume",
  "police_clearance",
  "medical_certificate",
  "other",
] as const;

export const STAFF_QUALIFICATION_TYPES = [
  "degree",
  "diploma",
  "certification",
  "training",
  "license",
] as const satisfies readonly StaffQualificationType[];

export const STAFF_RECORD_STATUS_VARIANT = {
  pending: "warning",
  verified: "success",
  rejected: "destructive",
} as const satisfies Record<StaffRecordStatus, string>;

/** The columns' lengths. */
export const STAFF_RECORD_TITLE_MAX = 200;
export const STAFF_DOCUMENT_NOTES_MAX = 500;
export const STAFF_QUALIFICATION_INSTITUTION_MAX = 200;
export const STAFF_QUALIFICATION_FIELD_MAX = 120;
export const STAFF_QUALIFICATION_GRADE_MAX = 50;

/** The fields a server error may name, shown under their input. */
export const STAFF_DOCUMENT_FIELDS = [
  "file_id",
  "document_type",
  "title",
  "notes",
  "expires_at",
] as const;
export const STAFF_QUALIFICATION_FIELDS = [
  "qualification_type",
  "title",
  "institution",
  "field_of_study",
  "year_awarded",
  "grade",
  "document_file_id",
] as const;
