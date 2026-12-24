import type { PermissionKey } from "@schoolhub/types";

import type { LeaveYearBasis } from "./hr-settings-type";

/** The hr-settings module's constants. */

export const HR_SETTINGS_QUERY_MODULE = "hr-settings";
export const HR_SETTINGS_RESOURCE = "settings";
/** One row per school, so the detail key's id is fixed. */
export const HR_SETTINGS_ID = "current";

/** The leave year rule needs the school key; HR's own fields take either (hr-leave §16). */
export const SCHOOL_SETTINGS_UPDATE: PermissionKey = "school.settings.update";
export const HR_SETTINGS_UPDATE: PermissionKey = "hr.settings.update";

const BASIS_SET: Record<LeaveYearBasis, true> = { session: true, fiscal: true };
export const LEAVE_YEAR_BASES = Object.keys(BASIS_SET) as LeaveYearBasis[];
/** A fiscal leave year starts on day 1 of one of these months. */
export const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

/** The fields a server error may name (a nested one reports under its parent). */
export const HR_SETTINGS_ERROR_FIELDS = [
  "leave_year",
  "default_leave_approval_chain",
  "escalation_days",
  "coverage_min_ratio",
] as const;
