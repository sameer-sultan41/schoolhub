import { statusesOf } from "@/lib/approval-queue";
import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type { LeaveTypeRecord } from "@/services/modules/leave-requests/leave-requests-type";
import type { StaffLeavePageQuery, StaffLeaveStatus } from "./staff-leave-requests-type";

/** The staff leave requests module's constants. */

/** The query-key module every staff leave read lives under; a write invalidates it. */
export const STAFF_LEAVE_QUERY_MODULE = "staff-leave-requests";
export const STAFF_LEAVE_MINE_RESOURCE = "mine";

/** `StaffLeaveRequestCreateSerializer.reason`'s `max_length`. */
export const STAFF_LEAVE_REASON_MAX_LENGTH = 1000;

/** The upload purpose of a staff leave document (`hr_leave/uploads.py`): never attendance's. */
export const STAFF_LEAVE_ATTACHMENT_PURPOSE = "hr.leave-attachment";

/** The audience no staff request can use (`AppliesTo.STUDENT`). */
export const STUDENT_ONLY: NonNullable<LeaveTypeRecord["applies_to"]> = "student";

/** The statuses `:cancel` accepts (`cancel_leave_request`): a rejected or cancelled one is a 409. */
export const STAFF_LEAVE_CANCELLABLE_STATUSES: readonly StaffLeaveStatus[] = [
  "pending",
  "approved",
];

/** Every status, keyed so the compiler checks the set against the generated enum. */
const STATUS_SET: Record<StaffLeaveStatus, true> = {
  pending: true,
  approved: true,
  rejected: true,
  cancelled: true,
};
export const STAFF_LEAVE_STATUSES = statusesOf(STATUS_SET);

const STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...STAFF_LEAVE_STATUSES];

/** My leave's URL filters (`useDataGridUrlState`): every status by default. */
export const MY_LEAVE_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) => STATUS_FILTER_VALUES.includes(value),
  },
  type: { default: "", isValid: (value: string) => value === "" || isUuid(value) },
};

/** Column id -> the list's `ordering` field (`ordering_fields`: start_date, created_at, status). */
export const MY_LEAVE_SORT_FIELD: Readonly<Record<string, string>> = {
  dates: "start_date",
};
export const MY_LEAVE_SORTABLE_IDS = Object.keys(MY_LEAVE_SORT_FIELD);
export const MY_LEAVE_DEFAULT_SORTING = [{ id: "dates", desc: true }];
export const MY_LEAVE_ACTIONS_COLUMN_ID = "actions";

/** camelCase `StaffLeavePageQuery` key -> the list's query param (the list has no search). */
export const STAFF_LEAVE_QUERY_FIELDS: ReadonlyArray<readonly [keyof StaffLeavePageQuery, string]> =
  [
    ["page", "page"],
    ["pageSize", "page_size"],
    ["ordering", "ordering"],
    ["status", "status"],
    ["leaveTypeId", "leave_type"],
  ];
