import type { PermissionKey } from "@schoolhub/types";

import { APPROVAL_STATUS_PENDING } from "@/lib/approval-queue";
import type { StaffLeavePageQuery, StaffLeaveStatus } from "./staff-leave-requests-type";

/** The staff-leave-requests module's constants. */

/** The query-key module every staff leave read lives under; a decision invalidates it. */
export const STAFF_LEAVE_QUERY_MODULE = "staff-leave-requests";
export const STAFF_LEAVE_LIST_RESOURCE = "list";
export const STAFF_LEAVE_DETAIL_RESOURCE = "detail";

export const STAFF_LEAVE_STATUS_PENDING: StaffLeaveStatus = APPROVAL_STATUS_PENDING;

/** Soonest start first: the request that starts next is the one to decide first. */
export const STAFF_LEAVE_QUEUE_ORDERING = "start_date";

/** `REASON_MAX_LENGTH` in `hr_leave/leave_requests/services.py`: every note and reason. */
export const STAFF_LEAVE_NOTE_MAX_LENGTH = 500;

/** `BULK_APPROVE_MAX`: the most ids one `:bulk-approve` takes. */
export const STAFF_LEAVE_BULK_MAX = 50;

/** The decision bodies' key for the note (`StaffLeaveDecisionSerializer.note`). */
export const STAFF_LEAVE_NOTE_FIELD = "note";

/** The fields a decision's server error can land under; any other folds into the form's message. */
export const STAFF_LEAVE_DECISION_ERROR_FIELDS = ["note"] as const;
export const STAFF_LEAVE_REASSIGN_ERROR_FIELDS = ["assignee_user_id", "reason"] as const;

/** `:approve` / `:reject` are `AnyOf(approve, create)`: a `reports_to` manager needs no approve key. */
export const HR_LEAVE_APPROVE_PERMISSION: PermissionKey = "hr.leave-request.approve";
export const HR_LEAVE_CREATE_PERMISSION: PermissionKey = "hr.leave-request.create";
/** The wide read: every request in the key's campus scope, not only the caller's queue. */
export const HR_LEAVE_VIEW_PERMISSION: PermissionKey = "hr.leave-request.view";
/** HR's override: `:reassign` and `:decide-as-admin`. */
export const HR_LEAVE_MANAGE_PERMISSION: PermissionKey = "hr.leave-request.manage";

/** The queue's two views: what waits on the caller, and (HR) every pending request in scope. */
export const APPROVALS_QUEUE_MINE = "mine";
export const APPROVALS_QUEUE_ALL = "all";
const APPROVALS_QUEUES: readonly string[] = [APPROVALS_QUEUE_MINE, APPROVALS_QUEUE_ALL];

/** The queue's URL filters (`useDataGridUrlState`): the caller's own queue by default. */
export const APPROVALS_URL_FILTERS = {
  queue: {
    default: APPROVALS_QUEUE_MINE,
    isValid: (value: string) => APPROVALS_QUEUES.includes(value),
  },
};

/** The queue has no sortable column; the sort is fixed (`STAFF_LEAVE_QUEUE_ORDERING`). */
export const APPROVALS_SORTABLE_IDS: readonly string[] = [];
export const APPROVALS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [];
export const APPROVALS_ACTIONS_COLUMN_ID = "actions";

/** The queue's data columns, in order: the ones a viewer may hide. The select and actions
 * columns are never hidden, so this list is the same in both queues and the URL state can be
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

/** camelCase `StaffLeavePageQuery` key -> the list's query param. */
export const STAFF_LEAVE_QUERY_FIELDS: ReadonlyArray<readonly [keyof StaffLeavePageQuery, string]> =
  [
    ["page", "page"],
    ["pageSize", "page_size"],
    ["ordering", "ordering"],
    ["status", "status"],
    ["awaitingMe", "awaiting_me"],
  ];

/** The bulk outcomes that approved the current step; every other one left it as it was. */
export const BULK_OUTCOMES_DECIDED: readonly string[] = ["approved", "pending"];
