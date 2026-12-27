import { STATUS_URL_FILTER } from "@/services/modules/school-organization/school-organization-constant";

/** The designations module's constants. Its reads live under `STAFF_QUERY_MODULE`, where every
 * designation picker already reads, so a write refreshes them. */

export const DESIGNATION_PAGE_RESOURCE = "designation-page";

/** Column id -> `?ordering=` field (`DesignationViewSet.ordering_fields`). */
export const DESIGNATION_SORT_FIELD: Record<string, string> = {
  name: "name",
  code: "code",
  level: "level",
};
export const DESIGNATION_SORTABLE_IDS = Object.keys(DESIGNATION_SORT_FIELD);
export const DESIGNATION_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "name", desc: false },
];
export const DESIGNATION_URL_FILTERS = { status: STATUS_URL_FILTER };

/** `Designation`'s column lengths, and the most its small-integer `level` holds. */
export const DESIGNATION_NAME_MAX = 100;
export const DESIGNATION_CODE_MAX = 20;
export const DESIGNATION_DESCRIPTION_MAX = 300;
export const DESIGNATION_LEVEL_MAX = 32767;

/** The fields a server error may name, shown under their input. */
export const DESIGNATION_ERROR_FIELDS = [
  "name",
  "code",
  "description",
  "level",
  "is_active",
] as const;
