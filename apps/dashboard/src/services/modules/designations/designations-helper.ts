import { changedFields } from "@/lib/helpers";
import type { DesignationInput, DesignationRecord } from "./designations-type";
import type { DesignationFormValues } from "./designations.schema";

/** The designations module's pure helpers. */

/** The form's starting values: the record's, or a new active designation. */
export function designationToFormValues(record?: DesignationRecord): DesignationFormValues {
  return {
    name: record?.name ?? "",
    code: record?.code ?? "",
    description: record?.description ?? "",
    level: record?.level == null ? "" : String(record.level),
    is_active: record?.is_active ?? true,
  };
}

/** The body to add one: a blank optional field is sent as `null`. */
export function buildDesignationInput(values: DesignationFormValues): DesignationInput {
  return {
    name: values.name,
    code: values.code || null,
    description: values.description || null,
    level: values.level === "" ? null : Number(values.level),
    is_active: values.is_active,
  };
}

/** The body for an edit: only what the user changed. */
export function buildDesignationChanges(
  values: DesignationFormValues,
  record: DesignationRecord,
): Partial<DesignationInput> {
  return changedFields(
    buildDesignationInput(values),
    buildDesignationInput(designationToFormValues(record)),
  );
}
