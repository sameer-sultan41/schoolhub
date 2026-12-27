import type { AuthenticatedUser, PermissionKey } from "@schoolhub/types";

import { changedFields } from "@/lib/helpers";
import { hasAnyPermission, hasPermission } from "@/lib/permissions";
import { STAFF_DOCUMENT_TYPES } from "./staff-records-constant";
import type {
  StaffDocumentInput,
  StaffQualificationInput,
  StaffQualificationRecord,
} from "./staff-records-type";
import type { StaffDocumentFormValues, StaffQualificationFormValues } from "./staff-records.schema";

/** The staff-records module's pure helpers. */

export type StaffDocumentType = (typeof STAFF_DOCUMENT_TYPES)[number];

/** A school may add types of its own, which have no translation. */
export function isBuiltInDocumentType(type: string): type is StaffDocumentType {
  return (STAFF_DOCUMENT_TYPES as readonly string[]).includes(type);
}

export function buildStaffDocumentInput(values: StaffDocumentFormValues): StaffDocumentInput {
  return { ...values, notes: values.notes || null, expires_at: values.expires_at || null };
}

/** The form's starting values: the record's, or a new degree. */
export function qualificationToFormValues(
  record?: StaffQualificationRecord,
): StaffQualificationFormValues {
  return {
    qualification_type: record?.qualification_type ?? "degree",
    title: record?.title ?? "",
    institution: record?.institution ?? "",
    field_of_study: record?.field_of_study ?? "",
    year_awarded: record?.year_awarded == null ? "" : String(record.year_awarded),
    grade: record?.grade ?? "",
    document_file_id: record?.document_file_id ?? "",
  };
}

export function buildQualificationInput(
  values: StaffQualificationFormValues,
): StaffQualificationInput {
  return {
    qualification_type: values.qualification_type,
    title: values.title,
    institution: values.institution || null,
    field_of_study: values.field_of_study || null,
    year_awarded: values.year_awarded === "" ? null : Number(values.year_awarded),
    grade: values.grade || null,
    document_file_id: values.document_file_id || null,
  };
}

/** The body for an edit: only what the user changed. */
export function buildQualificationChanges(
  values: StaffQualificationFormValues,
  record: StaffQualificationRecord,
): Partial<StaffQualificationInput> {
  return changedFields(
    buildQualificationInput(values),
    buildQualificationInput(qualificationToFormValues(record)),
  );
}

/** What each kind of record's routes need. `managers` opens a colleague's records
 * (`DOCUMENT_MANAGERS` and `QUALIFICATION_MANAGERS`, `staff_management/services.py`). */
const DOCUMENT_KEYS = {
  view: "staff.document.view",
  managers: ["staff.document.manage", "staff.document.verify", "staff.document.delete"],
} as const satisfies RecordKeys;
const QUALIFICATION_KEYS = {
  view: "staff.qualification.view",
  managers: ["staff.qualification.update", "staff.qualification.verify"],
} as const satisfies RecordKeys;

interface RecordKeys {
  view: PermissionKey;
  managers: readonly PermissionKey[];
}

function canSee(user: AuthenticatedUser | undefined, isOwn: boolean, keys: RecordKeys): boolean {
  return hasPermission(user, keys.view) && (isOwn || hasAnyPermission(user, keys.managers));
}

/** What this viewer is offered on one staff member's records. `accountId` is that person's own
 * account; the server decides either way. */
export function staffRecordAccess(user: AuthenticatedUser | undefined, accountId?: string | null) {
  const isOwn = user !== undefined && user.id === accountId;
  return {
    documents: {
      canView: canSee(user, isOwn, DOCUMENT_KEYS),
      canAdd: hasPermission(user, "staff.document.create"),
      canVerify: hasPermission(user, "staff.document.verify"),
      canDelete: hasPermission(user, "staff.document.delete"),
    },
    qualifications: {
      canView: canSee(user, isOwn, QUALIFICATION_KEYS),
      canAdd: hasPermission(user, "staff.qualification.create"),
      canEdit: hasPermission(user, "staff.qualification.update"),
      canVerify: hasPermission(user, "staff.qualification.verify"),
    },
  };
}

export type StaffRecordAccess = ReturnType<typeof staffRecordAccess>;
