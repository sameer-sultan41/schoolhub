import type { PermissionKey } from "@schoolhub/types";

import { APPROVAL_STATUS_PENDING, statusesOf } from "@/lib/approval-queue";
import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type { LeaveTypeRecord } from "@/services/modules/leave-requests/leave-requests-type";
import type { StaffLeavePageQuery, StaffLeaveStatus } from "./staff-leave-requests-type";

/** The staff-leave-requests module's constants. */

/** The query-key module every staff leave read lives under; any write invalidates it. */
export const STAFF_LEAVE_QUERY_MODULE = "staff-leave-requests";
export const STAFF_LEAVE_LIST_RESOURCE = "list";
export const STAFF_LEAVE_DETAIL_RESOURCE = "detail";
export const STAFF_LEAVE_MINE_RESOURCE = "mine";

export const STAFF_LEAVE_STATUS_PENDING: StaffLeaveStatus = APPROVAL_STATUS_PENDING;
export const STAFF_LEAVE_STATUS_APPROVED: StaffLeaveStatus = "approved";

/** Soonest start first: the request that starts next is the one to decide first. */
export const STAFF_LEAVE_QUEUE_ORDERING = "start_date";
/** Approved leave, newest start first: the leave HR takes back is usually recent. */
export const STAFF_LEAVE_APPROVED_ORDERING = "-start_date";

/** `REASON_MAX_LENGTH` in `hr_leave/leave_requests/services.py`: every note and reason. */
export const STAFF_LEAVE_NOTE_MAX_LENGTH = 500;

/** `BULK_APPROVE_MAX`: the most items one `:bulk-approve` takes. */
export const STAFF_LEAVE_BULK_MAX = 50;

/** `:revoke`'s key for its reason (`StaffLeaveRevokeSerializer.reason`). */
export const STAFF_LEAVE_REVOKE_FIELD = "reason";

/** The decision bodies' key for the note (`StaffLeaveDecisionSerializer.note`). */
export const STAFF_LEAVE_NOTE_FIELD = "note";

/** The fields a decision's server error can land under; any other folds into the form's message. */
export const STAFF_LEAVE_DECISION_ERROR_FIELDS = ["note"] as const;
export const STAFF_LEAVE_REVOKE_ERROR_FIELDS = ["reason"] as const;
export const STAFF_LEAVE_REASSIGN_ERROR_FIELDS = ["assignee_user_id", "reason"] as const;

/** `:approve` / `:reject` are `AnyOf(approve, create)`: a `reports_to` manager needs no approve key. */
export const HR_LEAVE_APPROVE_PERMISSION: PermissionKey = "hr.leave-request.approve";
export const HR_LEAVE_CREATE_PERMISSION: PermissionKey = "hr.leave-request.create";
/** The wide read: every request in the key's campus scope, not only the caller's queue. */
export const HR_LEAVE_VIEW_PERMISSION: PermissionKey = "hr.leave-request.view";
/** HR's override: `:reassign`, `:decide-as-admin` and `:revoke`. */
export const HR_LEAVE_MANAGE_PERMISSION: PermissionKey = "hr.leave-request.manage";

/** The queue's views: what waits on the caller and, for the wide read, every pending request
 * and every approved one in scope. */
export const APPROVALS_QUEUE_MINE = "mine";
export const APPROVALS_QUEUE_ALL = "all";
export const APPROVALS_QUEUE_APPROVED = "approved";
const APPROVALS_QUEUES: readonly string[] = [
  APPROVALS_QUEUE_MINE,
  APPROVALS_QUEUE_ALL,
  APPROVALS_QUEUE_APPROVED,
];

/** The queue's URL filters (`useDataGridUrlState`): the caller's own queue by default. */
export const APPROVALS_URL_FILTERS = {
  queue: {
    default: APPROVALS_QUEUE_MINE,
    isValid: (value: string) => APPROVALS_QUEUES.includes(value),
  },
  /** One staff member's approved leave; read only in the approved view. */
  staff: { default: "", isValid: (value: string) => value === "" || isUuid(value) },
};

/** The queue has no sortable column; the sort is fixed (`STAFF_LEAVE_QUEUE_ORDERING`). */
export const APPROVALS_SORTABLE_IDS: readonly string[] = [];
export const APPROVALS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [];
export const APPROVALS_ACTIONS_COLUMN_ID = "actions";

/** The queue's data columns, in order: the ones a viewer may hide. The select and actions
 * columns are never hidden, so this list is the same in every queue and the URL state can be
 * read before the columns (which depend on the queue) are built. */
export const APPROVALS_COLUMN_IDS = {
  staff: "staff",
  type: "type",
  dates: "dates",
  days: "days",
  step: "step",
  assignee: "assignee",
} as const;
export const APPROVALS_HIDEABLE_IDS: readonly string[] = Object.values(APPROVALS_COLUMN_IDS);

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
    ["staffId", "staff"],
    ["awaitingMe", "awaiting_me"],
  ];

/** The bulk outcomes that approved the current step; every other one left it as it was. */
export const BULK_OUTCOMES_DECIDED: readonly string[] = ["approved", "pending"];
