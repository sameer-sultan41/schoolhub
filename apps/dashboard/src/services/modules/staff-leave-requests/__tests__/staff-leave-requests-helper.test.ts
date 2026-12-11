import { buildUser } from "@/test-utils";

import {
  canOverrideStaffLeave,
  currentStaffLeaveStep,
  isBulkItemDecided,
  isOwnStaffLeave,
  toCoverageRisk,
} from "../staff-leave-requests-helper";
import {
  bulkOutcome,
  SECOND_STAFF_LEAVE_ID,
  staffLeaveRecord,
  staffLeaveStep,
} from "./staff-leave-requests-fixtures";

const hr = buildUser(["hr.leave-request.manage"]);

describe("staff-leave-requests-helper", () => {
  it("offers HR's override on a pending request HR did not file", () => {
    expect(canOverrideStaffLeave(staffLeaveRecord(), hr, true)).toBe(true);
    expect(canOverrideStaffLeave(staffLeaveRecord(), hr, false)).toBe(false);
    expect(canOverrideStaffLeave(staffLeaveRecord({ status: "approved" }), hr, true)).toBe(false);
    expect(canOverrideStaffLeave(staffLeaveRecord({ submitted_by: hr.id }), hr, true)).toBe(false);
    expect(canOverrideStaffLeave(staffLeaveRecord(), undefined, true)).toBe(false);
  });

  it("offers no override on a request filed on HR's own behalf", () => {
    const onBehalf = staffLeaveRecord({ subject_user_id: hr.id });
    expect(canOverrideStaffLeave(onBehalf, hr, true)).toBe(false);
    expect(isOwnStaffLeave(onBehalf, hr)).toBe(true);
    expect(isOwnStaffLeave(staffLeaveRecord({ subject_user_id: null }), hr)).toBe(false);
  });

  it("finds the step the pointer is on", () => {
    const second = staffLeaveStep({ id: "77777777-aaaa-4bbb-8ccc-000000000199", level: 2 });
    const request = staffLeaveRecord({
      current_approval_level: 2,
      approvals: [staffLeaveStep({ decision: "approved" }), second],
    });
    expect(currentStaffLeaveStep(request)).toBe(second);
  });

  it("reads a coverage risk of the expected shape, and nothing from any other", () => {
    expect(
      toCoverageRisk({
        department_id: "x",
        day: "2026-12-15",
        staff_total: 10,
        away_if_approved: 4,
        ratio: 0.6,
        below_threshold: true,
      }),
    ).toEqual({ day: "2026-12-15", staffTotal: 10, awayIfApproved: 4, belowThreshold: true });
    expect(toCoverageRisk(undefined)).toBeNull();
    expect(toCoverageRisk(null)).toBeNull();
    expect(toCoverageRisk({ day: "2026-12-15", staff_total: "10" })).toBeNull();
  });

  it("counts approved and moved-on items as decided, and nothing else", () => {
    const results = [
      bulkOutcome(),
      bulkOutcome({ id: SECOND_STAFF_LEAVE_ID, outcome: "pending" }),
      bulkOutcome({ id: "a", outcome: "refused" }),
      bulkOutcome({ id: "b", outcome: "not_found" }),
      bulkOutcome({ id: "c", outcome: "failed" }),
    ];
    expect(results.map((result) => isBulkItemDecided(result))).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});
