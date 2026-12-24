import { FILTER_ALL } from "@/lib/constants";
import type { LeaveAppliesTo, LeaveTypePageQuery } from "./leave-types-type";

/** The leave-types module's constants. Its reads share the leave queue's query module
 * (`LEAVE_TYPES_QUERY_MODULE`), so an edit here refreshes every type picker. */

export const LEAVE_TYPES_CONFIG_RESOURCE = "config-list";
export const LEAVE_TYPES_PAGE_SIZE = 25;
export const LEAVE_TYPES_ACTIONS_COLUMN_ID = "actions";

/** Every audience, keyed so the compiler checks the set against the generated enum. */
const APPLIES_TO_SET: Record<LeaveAppliesTo, true> = { staff: true, student: true, both: true };
export const LEAVE_APPLIES_TO = Object.keys(APPLIES_TO_SET) as LeaveAppliesTo[];
/** The model's default. */
export const DEFAULT_LEAVE_APPLIES_TO: LeaveAppliesTo = "both";
const APPLIES_TO_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...LEAVE_APPLIES_TO];

/** Column id -> `?ordering=` field (`LeaveTypeViewSet.ordering_fields`). */
export const LEAVE_TYPES_SORT_FIELD: Record<string, string> = { name: "name", code: "code" };
export const LEAVE_TYPES_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "name", desc: false },
];
export const LEAVE_TYPES_URL_FILTERS = {
  appliesTo: {
    default: FILTER_ALL,
    isValid: (value: string) => APPLIES_TO_FILTER_VALUES.includes(value),
  },
};

/** `LeaveType.name` / `.code` lengths. */
export const LEAVE_TYPE_NAME_MAX = 100;
export const LEAVE_TYPE_CODE_MAX = 20;

/** The fields a server error may name, shown under their input. */
export const LEAVE_TYPE_ERROR_FIELDS = [
  "name",
  "code",
  "applies_to",
  "is_paid",
  "requires_attachment",
  "max_consecutive_days",
  "is_active",
] as const;

/** A camelCase query key and the list's query param for it. */
export const LEAVE_TYPES_QUERY_FIELDS: ReadonlyArray<readonly [keyof LeaveTypePageQuery, string]> =
  [
    ["cursor", "cursor"],
    ["pageSize", "page_size"],
    ["ordering", "ordering"],
    ["search", "search"],
    ["appliesTo", "applies_to"],
  ];
