import type {
  HrAnomalies,
  HrAnomaly,
  HrReportRowOf,
  HrReportSummary,
  LopRow,
} from "../hr-reports-type";

/**
 * HR report shapes as the API sends them (`apps/api/apps/hr_leave/reports/serializers.py`,
 * `analytics/serializers.py`, `lop/serializers.py`): every report row carries its `kind`, and
 * day counts are decimal strings.
 */

export const HR_STAFF_ID = "a1111111-aaaa-4bbb-8ccc-000000000001";
export const HR_CAMPUS_ID = "a2222222-aaaa-4bbb-8ccc-000000000001";
export const HR_LEAVE_TYPE_ID = "a3333333-aaaa-4bbb-8ccc-000000000001";
export const HR_REQUEST_ID = "a4444444-aaaa-4bbb-8ccc-000000000001";
export const HR_JOB_ID = "a5555555-aaaa-4bbb-8ccc-000000000001";
export const HR_FILE_ID = "a6666666-aaaa-4bbb-8ccc-000000000001";
export const HR_AI_REQUEST_ID = "a7777777-aaaa-4bbb-8ccc-000000000001";

export const ACCEPTED = { data: { job_id: HR_JOB_ID }, meta: undefined, status: 202 };

const staff = {
  staff_id: HR_STAFF_ID,
  employee_number: "EMP-0042",
  staff_name: "Hina Aslam",
  department_name: "Science",
  designation_name: "Teacher",
};

export function leaveRegisterRow(
  overrides: Partial<HrReportRowOf<"leave-register">> = {},
): HrReportRowOf<"leave-register"> {
  return {
    ...staff,
    kind: "leave-register",
    leave_request_id: HR_REQUEST_ID,
    leave_type_id: HR_LEAVE_TYPE_ID,
    leave_type_name: "Annual",
    is_paid: true,
    start_date: "2026-12-01",
    end_date: "2026-12-02",
    day_part: "full",
    days_count: "2.0",
    status: "approved",
    submitted_at: "2026-11-20T09:00:00Z",
    decided_at: "2026-11-21T09:00:00Z",
    approvals: [
      {
        level: 1,
        decision: "approved",
        approver_id: null,
        approver_name: "Farah Javed",
        decided_at: "2026-11-21T09:00:00Z",
      },
    ],
    ...overrides,
  };
}

export function leaveBalanceRow(
  overrides: Partial<HrReportRowOf<"leave-balance">> = {},
): HrReportRowOf<"leave-balance"> {
  return {
    ...staff,
    kind: "leave-balance",
    balance_id: "a8888888-aaaa-4bbb-8ccc-000000000001",
    leave_type_id: HR_LEAVE_TYPE_ID,
    leave_type_name: "Annual",
    period_start: "2026-01-01",
    period_end: "2026-12-31",
    entitled_days: "20.0",
    carried_forward_days: "2.0",
    adjustment_days: "0.0",
    used_days: "5.0",
    pending_days: "1.0",
    available_days: "16.0",
    overdrawn: false,
    ...overrides,
  };
}

export function absenceCalendarRow(
  overrides: Partial<HrReportRowOf<"absence-calendar">> = {},
): HrReportRowOf<"absence-calendar"> {
  return {
    ...staff,
    kind: "absence-calendar",
    date_from: "2026-12-01",
    date_to: "2026-12-01",
    days_out: "1.0",
    leave_types: "Annual",
    ...overrides,
  };
}

export function attendanceExceptionRow(
  overrides: Partial<HrReportRowOf<"attendance-exceptions">> = {},
): HrReportRowOf<"attendance-exceptions"> {
  return {
    ...staff,
    kind: "attendance-exceptions",
    date: "2026-12-03",
    exception: "late",
    minutes: 25,
    check_in_time: "08:25:00",
    check_out_time: "14:00:00",
    ...overrides,
  };
}

export function lopReportRow(overrides: Partial<HrReportRowOf<"lop">> = {}): HrReportRowOf<"lop"> {
  return { ...lopRow(), kind: "lop", ...overrides };
}

export function staffHistoryRow(
  overrides: Partial<HrReportRowOf<"staff-history">> = {},
): HrReportRowOf<"staff-history"> {
  return {
    kind: "staff-history",
    date: "2024-08-01",
    event: "joined",
    detail: { employee_number: "EMP-0042" },
    ...overrides,
  };
}

export function lopRow(overrides: Partial<LopRow> = {}): LopRow {
  return {
    staff_id: HR_STAFF_ID,
    employee_number: "EMP-0042",
    full_name: "Hina Aslam",
    unpaid_days: "3.5",
    request_ids: [HR_REQUEST_ID],
    ...overrides,
  };
}

export function hrSummary(overrides: Partial<HrReportSummary> = {}): HrReportSummary {
  return {
    summary: "Leave rose in December, mostly annual leave in Science.",
    // Keys as `ai.summary_facts` emits them.
    facts: {
      period_start: "2026-11-01",
      period_end: "2026-11-30",
      request_count: "12",
      rows_shown: "12",
    },
    model: "test-model",
    prompt_version: "hr-report-summary@1",
    ai_request_id: HR_AI_REQUEST_ID,
    ai_generated: true,
    ...overrides,
  };
}

export function weekendAnomaly(overrides: Partial<HrAnomaly> = {}): HrAnomaly {
  return {
    staff_id: HR_STAFF_ID,
    staff_name: "Hina Aslam",
    employee_number: "EMP-0042",
    rule: "adjacent_weekend_sick",
    evidence: {
      sick_days: 5,
      adjacent_days: 4,
      share: 0.8,
      dates: ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"],
    },
    ...overrides,
  };
}

export function hrAnomalies(overrides: Partial<HrAnomalies> = {}): HrAnomalies {
  return {
    as_of: "2026-12-21",
    window_start: "2026-06-25",
    window_days: 180,
    rules: [
      { rule: "adjacent_weekend_sick", enabled: true, reason: null },
      { rule: "pre_holiday_cluster", enabled: true, reason: null },
      { rule: "lateness_outlier", enabled: true, reason: null },
    ],
    anomalies: [weekendAnomaly()],
    ...overrides,
  };
}
