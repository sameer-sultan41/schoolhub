import type { Page } from "@schoolhub/types";

import type {
  StaffLeaveApprovalRecord,
  StaffLeaveBulkOutcomeRecord,
  StaffLeaveRequestRecord,
} from "@/services";

// UUID-shaped, like every id the server sends.
export const STAFF_LEAVE_ID = "99999999-aaaa-4bbb-8ccc-000000000001";
export const SECOND_STAFF_LEAVE_ID = "99999999-aaaa-4bbb-8ccc-000000000002";
export const STAFF_ID = "33333333-aaaa-4bbb-8ccc-000000000001";
export const HR_USER_ID = "55555555-aaaa-4bbb-8ccc-000000000010";
export const MANAGER_USER_ID = "55555555-aaaa-4bbb-8ccc-000000000011";
export const NEW_ASSIGNEE_USER_ID = "55555555-aaaa-4bbb-8ccc-000000000012";
export const BALANCE_ID = "22222222-aaaa-4bbb-8ccc-000000000001";
export const CASUAL_TYPE_ID = "66666666-aaaa-4bbb-8ccc-000000000011";

/** `eligibility.ASSIGNED_ELSEWHERE`, as a bulk item's refusal carries it. */
export const ASSIGNED_ELSEWHERE = "This step is assigned to someone else.";

/** One step of the chain, waiting on the staff member's manager. */
export function staffLeaveStep(
  overrides: Partial<StaffLeaveApprovalRecord> = {},
): StaffLeaveApprovalRecord {
  return {
    id: "77777777-aaaa-4bbb-8ccc-000000000101",
    level: 1,
    step_kind: "reports_to",
    assignee_role_id: null,
    assignee_user_id: MANAGER_USER_ID,
    assignee_name: "Farah Javed",
    approver_id: null,
    approver_name: null,
    decision: "pending",
    decided_at: null,
    note: null,
    ...overrides,
  };
}

/** Hina's three days of casual leave, filed by herself, waiting at step 1 of 1. */
export function staffLeaveRecord(
  overrides: Partial<StaffLeaveRequestRecord> = {},
): StaffLeaveRequestRecord {
  return {
    id: STAFF_LEAVE_ID,
    staff_id: STAFF_ID,
    staff_name: "Hina Aslam",
    employee_number: "EMP-0042",
    campus_id: "11111111-aaaa-4bbb-8ccc-000000000001",
    subject_user_id: "55555555-aaaa-4bbb-8ccc-000000000020",
    submitted_by: "55555555-aaaa-4bbb-8ccc-000000000020",
    submitted_by_name: "Hina Aslam",
    leave_type_id: CASUAL_TYPE_ID,
    leave_type_name: "Casual leave",
    leave_balance_id: BALANCE_ID,
    start_date: "2026-12-14",
    end_date: "2026-12-16",
    day_part: "full",
    days_count: "3.0",
    reason: "Family wedding",
    attachment_file_id: null,
    status: "pending",
    current_approval_level: 1,
    decided_at: null,
    approvals: [staffLeaveStep()],
    created_at: "2026-12-10T08:00:00Z",
    updated_at: "2026-12-10T08:00:00Z",
    ...overrides,
  };
}

/** Bilal's one day, a second request in the same queue. */
export function secondStaffLeaveRecord(
  overrides: Partial<StaffLeaveRequestRecord> = {},
): StaffLeaveRequestRecord {
  return staffLeaveRecord({
    id: SECOND_STAFF_LEAVE_ID,
    staff_id: "33333333-aaaa-4bbb-8ccc-000000000002",
    staff_name: "Bilal Ahmed",
    employee_number: "EMP-0043",
    subject_user_id: "55555555-aaaa-4bbb-8ccc-000000000021",
    submitted_by: "55555555-aaaa-4bbb-8ccc-000000000021",
    submitted_by_name: "Bilal Ahmed",
    start_date: "2026-12-18",
    end_date: "2026-12-18",
    days_count: "1.0",
    approvals: [staffLeaveStep({ id: "77777777-aaaa-4bbb-8ccc-000000000102" })],
    ...overrides,
  });
}

/** One page-numbered page, as `/staff-leave-requests` (`PageNumberPagination`) returns it. */
export function staffLeavePage(items: StaffLeaveRequestRecord[]): Page<StaffLeaveRequestRecord> {
  return {
    items,
    pagination: { page: 1, page_size: 10, total_count: items.length, total_pages: 1 },
  };
}

/** A bulk item's outcome. */
export function bulkOutcome(
  overrides: Partial<StaffLeaveBulkOutcomeRecord> = {},
): StaffLeaveBulkOutcomeRecord {
  return { id: STAFF_LEAVE_ID, outcome: "approved", code: null, message: null, ...overrides };
}
