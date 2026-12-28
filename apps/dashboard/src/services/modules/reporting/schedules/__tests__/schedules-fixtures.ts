import type { ReportRunRecord, ReportScheduleRecord } from "@/services";
import { SAVED_REPORT_ID } from "@/services/modules/reporting/saved-reports/__tests__/saved-reports-fixtures";

export const SCHEDULE_ID = "cccccccc-1111-4111-8111-111111111111";
export const AYESHA = { id: "dddddddd-1111-4111-8111-111111111111", name: "Ayesha Khan" };
export const PRINCIPALS = { id: "eeeeeeee-1111-4111-8111-111111111111", name: "Principal" };

/** The viewer's own weekly schedule at a Karachi school, as `/report-schedules` answers it. */
export function reportSchedule(
  overrides: Partial<ReportScheduleRecord> = {},
): ReportScheduleRecord {
  return {
    id: SCHEDULE_ID,
    saved_report_id: SAVED_REPORT_ID,
    saved_report_name: "December collection",
    report_key: "fees.collection-by-method",
    frequency: "weekly",
    run_at: { time: "07:30", weekday: 0 },
    timezone: "Asia/Karachi",
    format: "pdf",
    recipient_users: [AYESHA],
    recipient_roles: [PRINCIPALS],
    is_active: true,
    paused_reason: null,
    next_run_at: "2026-12-28T02:30:00Z",
    last_run_at: null,
    last_run_status: null,
    owner_name: "Test User",
    is_own: true,
    owner_can_send: true,
    created_at: "2026-12-20T09:00:00Z",
    updated_at: "2026-12-20T09:00:00Z",
    ...overrides,
  };
}

/** A run that reached Ayesha and left Bilal out. */
export function scheduleRun(overrides: Partial<ReportRunRecord> = {}): ReportRunRecord {
  return {
    id: "ffffffff-1111-4111-8111-111111111111",
    scheduled_for: "2026-12-21T02:30:00Z",
    local_date: "2026-12-21",
    status: "succeeded",
    reason: null,
    deliveries: [
      {
        user_id: AYESHA.id,
        user_name: AYESHA.name,
        status: "delivered",
        reason: null,
        delivered_at: "2026-12-21T02:31:00Z",
      },
      {
        user_id: "dddddddd-2222-4222-8222-222222222222",
        user_name: "Bilal Ahmed",
        status: "skipped",
        reason: "no_access",
        delivered_at: null,
      },
    ],
    ...overrides,
  };
}
