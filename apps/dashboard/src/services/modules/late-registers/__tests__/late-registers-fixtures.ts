import type { Page } from "@schoolhub/types";

import type { LateRegisterDetail, LateRegisterRecord } from "@/services";
import { REQUESTER_ID } from "@/services/modules/attendance-corrections/__tests__/attendance-corrections-fixtures";
import {
  OTHER_STUDENT_ID,
  SECTION_ID,
  SESSION_ID,
  STUDENT_ID,
} from "@/services/modules/student-attendance/__tests__/student-attendance-fixtures";

export const LATE_REGISTER_ID = "88888888-aaaa-4bbb-8ccc-000000000001";
export const OTHER_LATE_REGISTER_ID = "88888888-aaaa-4bbb-8ccc-000000000002";

/** The sentences `late_registers.py` raises, as the envelope carries them. */
export const ALREADY_WAITING = "This register is already waiting for approval.";
export const MARKED_SINCE_SENT =
  "Some of these students were marked after this register was sent. Reject it so it can be sent again.";

/** Grade 5-A's register for a locked day, sent by another user and waiting. */
export function lateRegister(overrides: Partial<LateRegisterRecord> = {}): LateRegisterRecord {
  return {
    id: LATE_REGISTER_ID,
    section_id: SECTION_ID,
    section_name: "A",
    class_name: "Grade 5",
    period_id: null,
    period_name: null,
    academic_session_id: SESSION_ID,
    attendance_date: "2026-10-10",
    counts: { present: 1, absent: 0, late: 1, half_day: 0, excused: 0 },
    reason: "The class teacher was away",
    status: "pending",
    requested_by: REQUESTER_ID,
    requested_by_name: "Imran Siddiqui",
    reviewed_by: null,
    reviewed_by_name: null,
    reviewed_at: null,
    review_note: null,
    created_at: "2026-10-12T09:00:00Z",
    updated_at: "2026-10-12T09:00:00Z",
    ...overrides,
  };
}

/** The same register with its two students' marks. */
export function lateRegisterDetail(): LateRegisterDetail {
  return {
    ...lateRegister(),
    entries: [
      {
        student_id: STUDENT_ID,
        status: "late",
        check_in_time: "08:25:00",
        check_out_time: null,
        remarks: "Bus broke down",
        student_name: "Amna Raza",
        admission_number: "ADM-001",
      },
      {
        student_id: OTHER_STUDENT_ID,
        status: "present",
        check_in_time: null,
        check_out_time: null,
        remarks: null,
        student_name: null,
        admission_number: null,
      },
    ],
  };
}

export function lateRegisterPage(items: LateRegisterRecord[]): Page<LateRegisterRecord> {
  return { items, pagination: { next_cursor: null, previous_cursor: null, page_size: 25 } };
}
