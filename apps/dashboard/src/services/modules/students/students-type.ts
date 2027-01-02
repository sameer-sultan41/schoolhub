import type { ApiSchemas } from "@schoolhub/api-client";
import type { GenderValue } from "@schoolhub/types";
import type { ExportJobResult } from "@/services/modules/jobs/jobs-service";

/**
 * The students module's domain types — single source of truth, so a type isn't
 * redeclared (even structurally identically) in more than one file. Everything here is
 * re-exported through `./index` and, where a feature file needs it, `@/services`.
 */

/** The generated wire shape — see
 * `docs/decisions/0017-generated-wire-types-for-new-domains.md`. */
export type StudentRecord = ApiSchemas["Student"];

export interface StudentsPageQuery {
  page: number;
  pageSize: number;
  search?: string;
  ordering?: string;
  status?: string;
  campusId?: string;
  houseId?: string;
  academicSessionId?: string;
  classId?: string;
  sectionId?: string;
}

/** camelCase, matching every other service input type in this codebase. Nullable
 * fields are `| null` so a caller can explicitly clear them on update. */
export interface CreateStudentInput {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: GenderValue;
  campusId: string;
  admissionDate: string;
  preferredName?: string | null;
  houseId?: string | null;
  photoFileId?: string | null;
  bloodGroup?: string | null;
  nationality?: string | null;
  religion?: string | null;
  previousSchool?: string | null;
  medicalNotes?: string | null;
  address?: Record<string, unknown> | null;
}

export type UpdateStudentInput = Partial<CreateStudentInput>;

export interface WithdrawStudentInput {
  reason: string;
  effectiveDate: string;
  /** Withdraw despite an uncleared item; needs `students.withdrawal.approve`. */
  waiveClearance: boolean;
}

/** `enroll`'s response, and `change-section`'s — both return the enrollment record
 * (`StudentEnrollmentSerializer`), not the student. */
export type StudentEnrollmentRecord = ApiSchemas["StudentEnrollment"];

/** The `/students/{id}/history` timeline — a discriminated union of enrollment and
 * transfer events, matching the server's own polymorphic response. */
export type StudentHistoryEvent = ApiSchemas["StudentHistoryEvent"];

/** `change_section` accepts no `class_id` — the class is implied by the chosen
 * section, never submitted directly (confirmed against
 * `ChangeSectionRequestSerializer`). */
export interface EnrollStudentInput {
  academicSessionId: string;
  classId: string;
  sectionId: string;
  enrollmentDate: string;
  rollNumber?: string;
  capacityOverrideReason?: string;
}

export interface ChangeStudentSectionInput {
  sectionId: string;
  rollNumber?: string;
  capacityOverrideReason?: string;
}

export type EmergencyContactRecord = ApiSchemas["EmergencyContact"];
export type StudentDocumentRecord = ApiSchemas["StudentDocument"];
/** The generated enum (`schema.d.ts`'s `DocumentVerificationDecisionEnum`, already
 * `"verified" | "rejected"`) — aliased, not hand-written, per ADR-0017. */
export type DocumentVerificationDecision = ApiSchemas["DocumentVerificationDecisionEnum"];

/** A student's or guardian's portal account state (ADR-0033): `none` (no account),
 * `invited`/`expired`/`send_failed` (an invitation not yet accepted), `active`, or
 * `inactive` (access ended). */
export type PortalStatus = ApiSchemas["PortalStatusEnum"];

/** `POST /students/{id}:invite`'s and `POST /guardians/{id}:invite`'s response. */
export type PortalInviteResult = ApiSchemas["PortalInviteResponse"];

/** `POST /id-cards:generate`'s request body. */
export type IdCardGenerateBody = ApiSchemas["IdCardGenerateRequest"];

/** A finished ID-card job's `result` — the merged PDF's file id, how many cards it
 * holds, and how many of them print a placeholder because the stored photo could not be
 * read (absent from a job that ran before the count existed). */
export interface IdCardJobResult extends ExportJobResult {
  count: number;
  unreadable_photos?: number;
}

export interface AddEmergencyContactInput {
  name: string;
  relationship: string;
  phone: string;
  altPhone?: string;
  priority: number;
  notes?: string;
}

export interface UploadDocumentInput {
  fileId: string;
  documentType: string;
  title: string;
  notes?: string;
  expiresAt?: string;
}

/** The directory table's view-model row, derived from `StudentRecord` by
 * `toStudentRow` (`src/features/students/student-row.ts`) and shared by the columns,
 * detail sheet and directory table. */
export interface StudentRow {
  id: string;
  admissionNumber: string;
  name: string;
  status: string;
  campus: string;
  house: string | null;
  admissionDate: string;
  updatedAt: string;
  /** Already resolved through `stableSignedUrl` and normalized to `undefined` (not
   * `null`) once here, so every consumer can pass it straight to `AvatarImage src`
   * without repeating the null-check. */
  signedPhotoUrl: string | undefined;
}

export type StudentImportMode = ApiSchemas["StudentImportRequest"]["mode"];
export type StudentImportDateFormat = ApiSchemas["StudentImportRequest"]["date_format"];

export interface StudentImportOptions {
  mode: StudentImportMode;
  dateFormat: StudentImportDateFormat;
  academicSessionId: string;
}
