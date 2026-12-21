import type { Page } from "@schoolhub/types";

import type {
  LeaveBalanceRecord,
  LeaveTypeRecord,
  StaffLeaveApprovalRecord,
  StaffLeaveRequestRecord,
} from "@/services";

// UUID-shaped, like every id the server sends.
export const STAFF_LEAVE_ID = "99999999-aaaa-4bbb-8ccc-000000000001";
export const STARTED_LEAVE_ID = "99999999-aaaa-4bbb-8ccc-000000000002";
export const DECIDED_LEAVE_ID = "99999999-aaaa-4bbb-8ccc-000000000003";
export const STAFF_ID = "33333333-aaaa-4bbb-8ccc-000000000001";
/** The staff member's sign-in: they file their own leave. */
export const STAFF_USER_ID = "55555555-aaaa-4bbb-8ccc-0000000000b2";
export const ANNUAL_TYPE_ID = "66666666-aaaa-4bbb-8ccc-0000000000a1";
export const SICK_STAFF_TYPE_ID = "66666666-aaaa-4bbb-8ccc-0000000000a2";
export const STUDENT_TYPE_ID = "66666666-aaaa-4bbb-8ccc-0000000000a3";
export const BALANCE_ID = "22222222-aaaa-4bbb-8ccc-000000000001";
export const MANAGER_USER_ID = "55555555-aaaa-4bbb-8ccc-0000000000b1";
export const STAFF_ATTACHMENT_ID = "44444444-aaaa-4bbb-8ccc-0000000000b1";

/** One step of the chain: the person's manager, still waiting. */
export function staffStep(
  overrides: Partial<StaffLeaveApprovalRecord> = {},
): StaffLeaveApprovalRecord {
  return {
    id: "77777777-aaaa-4bbb-8ccc-0000000000b1",
    level: 1,
    step_kind: "reports_to",
    assignee_role_id: null,
    assignee_user_id: MANAGER_USER_ID,
    assignee_name: "Imran Siddiqui",
    approver_id: null,
    approver_name: null,
    decision: "pending",
    decided_at: null,
    note: null,
    ...overrides,
  };
}

/** A pending two-day annual leave far in the future, waiting at the manager's step. */
export function staffLeaveRecord(
  overrides: Partial<StaffLeaveRequestRecord> = {},
): StaffLeaveRequestRecord {
  return {
    id: STAFF_LEAVE_ID,
    staff_id: STAFF_ID,
    staff_name: "Hina Khan",
    employee_number: "EMP-0042",
    campus_id: "11111111-aaaa-4bbb-8ccc-000000000001",
    subject_user_id: STAFF_USER_ID,
    submitted_by: STAFF_USER_ID,
    submitted_by_name: "Hina Khan",
    leave_type_id: ANNUAL_TYPE_ID,
    leave_type_name: "Annual leave",
    leave_balance_id: BALANCE_ID,
    start_date: "2099-03-10",
    end_date: "2099-03-11",
    day_part: "full",
    days_count: "2.0",
    reason: "Family wedding",
    attachment_file_id: null,
    status: "pending",
    current_approval_level: 1,
    decided_at: null,
    approvals: [staffStep()],
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

/** One offset page, as `fetchPage` returns it. */
export function staffLeavePage(
  items: StaffLeaveRequestRecord[],
  total = items.length,
): Page<StaffLeaveRequestRecord> {
  return {
    items,
    pagination: { page: 1, page_size: 10, total_count: total, total_pages: 1 },
  };
}

/** A staff leave type; `applies_to` defaults to staff. */
export function staffLeaveType(overrides: Partial<LeaveTypeRecord> = {}): LeaveTypeRecord {
  return {
    id: ANNUAL_TYPE_ID,
    name: "Annual leave",
    code: "AL",
    applies_to: "staff",
    is_paid: true,
    requires_attachment: false,
    max_consecutive_days: null,
    is_active: true,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

/** This leave year's annual balance: 12 days, 2 used, 2 held, 8 available. */
export function leaveBalance(overrides: Partial<LeaveBalanceRecord> = {}): LeaveBalanceRecord {
  return {
    id: BALANCE_ID,
    staff_id: STAFF_ID,
    staff_name: "Hina Khan",
    staff_user_id: STAFF_USER_ID,
    leave_type_id: ANNUAL_TYPE_ID,
    leave_type_name: "Annual leave",
    leave_policy_id: "22222222-aaaa-4bbb-8ccc-0000000000f1",
    period_start: "2026-08-01",
    period_end: "2027-07-31",
    entitled_days: "12.0",
    carried_forward_days: "0.0",
    adjustment_days: "0.0",
    used_days: "2.0",
    pending_days: "2.0",
    available_days: 8,
    created_at: "2026-08-01T00:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}
