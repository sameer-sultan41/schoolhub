import { STUDENT_STATUS_VALUES } from "@schoolhub/types";
import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type { PortalStatus, StudentsPageQuery, UpdateStudentInput } from "./students-type";

/** The students module's constants — collected here so every feature file under
 * `src/features/students/` shares one definition instead of repeating the literal. */

/** The query-key module the students reads live under, so a student write stales another
 * screen's student search too. */
export const STUDENTS_QUERY_MODULE = "students";

/** The one status a student can be withdrawn from, and the directory's default status
 * filter. */
export const STUDENT_WITHDRAWABLE_STATUS = "active";

/** Sentinel for "no filter" in a directory `Select` — the actual query omits the param
 * entirely rather than sending this literal string. The same value the URL carries for it. */
export const STUDENT_FILTER_ALL = FILTER_ALL;

/** Sentinel for "no house selected" in the student form — mirrors `STUDENT_FILTER_ALL`'s
 * role but for the form's House field, which has no real `"unset"` API value. */
export const UNSET_VALUE = "unset";

/** Column id -> the real `?ordering=` field name the `/students` list endpoint accepts. */
export const SORT_FIELD: Record<string, string> = {
  name: "last_name",
  admissionNumber: "admission_number",
  admissionDate: "admission_date",
  status: "status",
  campus: "campus_name",
};

/** Column ids the directory may be sorted by — `sort` values the URL is allowed to carry. */
export const STUDENT_SORTABLE_IDS = Object.keys(SORT_FIELD);

/** The directory's default sort: none, so the API's own order applies. */
export const STUDENT_DEFAULT_SORTING: { id: string; desc: boolean }[] = [];

/** Every value the status filter can hold: a real status, or "all". */
const STUDENT_STATUS_FILTER_VALUES: readonly string[] = [
  STUDENT_FILTER_ALL,
  ...STUDENT_STATUS_VALUES,
];

/** The directory's URL filters (`useDataGridUrlState`): URL key -> default and validator.
 * Every id filter must be a UUID, so a hand-edited value is never sent to the API. */
export const STUDENT_URL_FILTERS = {
  status: {
    default: STUDENT_WITHDRAWABLE_STATUS,
    isValid: (value: string) => STUDENT_STATUS_FILTER_VALUES.includes(value),
  },
  campus: { default: "", isValid: isUuid },
  house: { default: "", isValid: isUuid },
  session: { default: "", isValid: isUuid },
  class: { default: "", isValid: isUuid },
  section: { default: "", isValid: isUuid },
};

/** camelCase `UpdateStudentInput` key -> the API's snake_case body key. Drives
 * `toStudentBody` (`students-helper.ts`) — kept here, not inline in that function, so
 * every field-name mapping in the module has one place a reviewer can check. */
export const STUDENT_BODY_FIELDS: ReadonlyArray<readonly [keyof UpdateStudentInput, string]> = [
  ["firstName", "first_name"],
  ["lastName", "last_name"],
  ["dateOfBirth", "date_of_birth"],
  ["gender", "gender"],
  ["campusId", "campus_id"],
  ["admissionDate", "admission_date"],
  ["preferredName", "preferred_name"],
  ["houseId", "house_id"],
  ["photoFileId", "photo_file_id"],
  ["bloodGroup", "blood_group"],
  ["nationality", "nationality"],
  ["religion", "religion"],
  ["previousSchool", "previous_school"],
  ["medicalNotes", "medical_notes"],
  ["address", "address"],
];

/** camelCase `StudentsPageQuery` key -> the `/students` list endpoint's `?`-string
 * param name. Drives `toStudentsQueryParams` (`students-helper.ts`); `page`/`page_size`
 * aren't here since they're always sent, never conditionally included. */
export const STUDENTS_QUERY_FIELDS: ReadonlyArray<readonly [keyof StudentsPageQuery, string]> = [
  ["search", "search"],
  ["ordering", "ordering"],
  ["status", "status"],
  ["campusId", "campus_id"],
  ["houseId", "house_id"],
  ["academicSessionId", "academic_session_id"],
  ["classId", "class_id"],
  ["sectionId", "section_id"],
];

export const DOCUMENT_TYPES = [
  "birth_certificate",
  "prior_transfer_certificate",
  "immunization_record",
  "photo_id",
  "prior_report_card",
  "other",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/** Mirror `COLUMNS` (`apps/api/apps/student_management/student_imports/columns.py`), so the person
 * picking a file sees the headings it needs before they upload it. */
export const STUDENT_IMPORT_REQUIRED_COLUMNS = [
  "first_name",
  "last_name",
  "date_of_birth",
  "gender",
  "admission_date",
  "campus_code",
  "class",
  "section",
  "guardian_relationship",
  "guardian_first_name",
  "guardian_last_name",
  "guardian_phone",
] as const;
export const STUDENT_IMPORT_OPTIONAL_COLUMNS = [
  "admission_number",
  "preferred_name",
  "blood_group",
  "nationality",
  "religion",
  "previous_school",
  "same_name_reason",
  "roll_number",
  "guardian_national_id",
  "guardian_email",
  "guardian_occupation",
  "guardian2_relationship",
  "guardian2_first_name",
  "guardian2_last_name",
  "guardian2_phone",
  "guardian2_national_id",
  "guardian2_email",
  "guardian2_occupation",
  "emergency_contact_name",
  "emergency_contact_relationship",
  "emergency_contact_phone",
] as const;

/** Per user as well as per tab: a different sign-in in the same tab never reconnects to
 * someone else's import. */
/** How dates typed as text are written; an Excel date cell is read either way. */
export const STUDENT_IMPORT_DATE_FORMATS = ["iso", "dmy"] as const;
export const STUDENT_IMPORT_TEMPLATE_FILENAME = "student-import-template.xlsx";
export const STUDENT_IMPORT_JOB_STORAGE_PREFIX = "schoolhub:students-import-job:";

/** The key the bulk import needs (`students.student.import`, `student_management/permissions.py`). */
export const STUDENT_IMPORT_PERMISSION = "students.student.import";

/** `/students?import=1` opens the import dialog (the onboarding wizard's students step links
 * there); the toolbar removes the key once it has read it. */
export const STUDENT_IMPORT_URL_PARAM = "import";
export const STUDENT_IMPORT_URL_VALUE = "1";

/** Download-name hints for the export CSV and the batch ID-card PDF (see `downloadFile`). */
export const STUDENT_EXPORT_FILENAME = "students-export.csv";
export const ID_CARDS_FILENAME = "id-cards.pdf";

/** Nested under one student — a handful of rows, fetched in one page. Matches the real
 * `EmergencyContactLinkViewSet`/`StudentDocumentLinkViewSet` precedent: both are
 * nested-under-one-student lists with no independent pagination UI. */
export const RELATION_PAGE_SIZE = 50;

/** The key a student's or guardian's portal invite needs (`students.portal-account.invite`,
 * `apps/api/apps/student_management/permissions.py`; school_admin and principal). */
export const PORTAL_INVITE_PERMISSION = "students.portal-account.invite";

/** Every `portal_status`, for the label map and its tests. */
export const PORTAL_STATUSES = [
  "none",
  "invited",
  "expired",
  "send_failed",
  "active",
  "inactive",
] as const satisfies readonly PortalStatus[];

/** Statuses with an unaccepted invitation: the button resends it. */
export const PORTAL_RESEND_STATUSES: readonly PortalStatus[] = [
  "invited",
  "expired",
  "send_failed",
];

/** Statuses with no usable account: the button sends a first (or fresh) invitation. */
export const PORTAL_INVITE_STATUSES: readonly PortalStatus[] = ["none", "inactive"];

type PortalBadgeVariant = "secondary" | "info" | "warning" | "destructive" | "success";

/** `portal_status` -> badge variant. */
export const PORTAL_STATUS_VARIANT = {
  none: "secondary",
  invited: "info",
  expired: "warning",
  send_failed: "destructive",
  active: "success",
  inactive: "secondary",
} as const satisfies Record<PortalStatus, PortalBadgeVariant>;

/** The 409 codes an invite can refuse with (`core/rbac/invitations/exceptions.py`). Not in
 * `API_ERROR_CODES` (the `audience_changed` precedent), so the button maps them by string. */
export const PORTAL_INVITE_CONFLICT_CODES = [
  "email_in_use",
  "already_active",
  "portal_disabled",
  "not_eligible",
] as const;

/** `meta.reason` of a withdrawal refused for an uncleared item (`CLEARANCE_BLOCKED` in
 * `apps/api/apps/student_management/services.py`). */
export const CLEARANCE_BLOCKED_REASON = "clearance_blocked";
