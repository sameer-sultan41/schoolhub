import type { QueryParams } from "@schoolhub/api-client";

import { copyMappedFields } from "@/lib/helpers";
import { DEFAULT_LEAVE_APPLIES_TO, LEAVE_TYPES_QUERY_FIELDS } from "./leave-types-constant";
import type {
  LeaveAppliesTo,
  LeaveTypeInput,
  LeaveTypePageQuery,
  LeaveTypeRecord,
} from "./leave-types-type";
import type { LeaveTypeFormValues } from "./leave-types.schema";

/** The leave-types module's pure helpers. */

/** The list's query string: only the filters given are sent. */
export function toLeaveTypeQueryParams(query: LeaveTypePageQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    LEAVE_TYPES_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

/** The audience filter's URL value as the query's, `undefined` for "all". */
export function appliesToFilter(value: string): LeaveAppliesTo | undefined {
  return value === "staff" || value === "student" || value === "both" ? value : undefined;
}

/** The form's starting values: the record's, or a new paid type for everyone. */
export function leaveTypeToFormValues(record?: LeaveTypeRecord): LeaveTypeFormValues {
  return {
    name: record?.name ?? "",
    code: record?.code ?? "",
    applies_to: record?.applies_to ?? DEFAULT_LEAVE_APPLIES_TO,
    is_paid: record?.is_paid ?? true,
    requires_attachment: record?.requires_attachment ?? false,
    max_consecutive_days:
      record?.max_consecutive_days == null ? "" : String(record.max_consecutive_days),
    is_active: record?.is_active ?? true,
  };
}

/** The body for create and edit alike: a blank longest run is sent as `null` (no limit). */
export function buildLeaveTypeInput(values: LeaveTypeFormValues): LeaveTypeInput {
  return {
    ...values,
    max_consecutive_days:
      values.max_consecutive_days === "" ? null : Number(values.max_consecutive_days),
  };
}
