import {
  bulkOutcome,
  SECOND_STAFF_LEAVE_ID,
  STAFF_LEAVE_ID,
  staffLeaveRecord,
  staffStep,
} from "@/test-fixtures/hr-leave";
import { buildUser } from "@/test-utils";

import {
  canOverrideStaffLeave,
  canRevokeStaffLeave,
  currentStep,
  isBulkItemDecided,
  isCancellable,
  isOwnStaffLeave,
  isStaffApplicable,
  statusFilterToStaffStatus,
  toStaffLeaveBulkItems,
} from "../staff-leave-requests-helper";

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

  it("offers taking leave back on approved leave that is not the viewer's own", () => {
    const approved = staffLeaveRecord({ status: "approved" });
    expect(canRevokeStaffLeave(approved, hr, true)).toBe(true);
    expect(canRevokeStaffLeave(approved, hr, false)).toBe(false);
    expect(canRevokeStaffLeave(approved, undefined, true)).toBe(false);
    expect(canRevokeStaffLeave(staffLeaveRecord(), hr, true)).toBe(false);
    expect(canRevokeStaffLeave({ ...approved, subject_user_id: hr.id }, hr, true)).toBe(false);
    // HR filed it for someone else: the server lets them take it back.
    expect(canRevokeStaffLeave({ ...approved, submitted_by: hr.id }, hr, true)).toBe(true);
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

const TODAY = "2099-03-09";

describe("toStaffLeaveBulkItems", () => {
  it("pairs each request with the step level its row showed", () => {
    const rows = [
      staffLeaveRecord(),
      staffLeaveRecord({ id: SECOND_STAFF_LEAVE_ID, current_approval_level: 2 }),
    ];

    expect(toStaffLeaveBulkItems(rows)).toEqual([
      { id: STAFF_LEAVE_ID, level: 1 },
      { id: SECOND_STAFF_LEAVE_ID, level: 2 },
    ]);
  });
});

describe("isCancellable", () => {
  it.each(["pending", "approved"] as const)("offers a %s request before its start", (status) => {
    expect(isCancellable(staffLeaveRecord({ status }), TODAY)).toBe(true);
  });

  it("refuses on the start date itself, as the server does (start_date <= today)", () => {
    expect(isCancellable(staffLeaveRecord({ start_date: TODAY }), TODAY)).toBe(false);
  });

  it.each(["rejected", "cancelled"] as const)("refuses a %s request", (status) => {
    expect(isCancellable(staffLeaveRecord({ status }), TODAY)).toBe(false);
  });
});

describe("currentStep", () => {
  it("finds the step at the request's pointer", () => {
    const second = staffStep({ id: "s2", level: 2, step_kind: "any", assignee_name: null });
    const request = staffLeaveRecord({
      current_approval_level: 2,
      approvals: [staffStep({ decision: "approved" }), second],
    });

    expect(currentStep(request)).toBe(second);
  });

  it("is null once the request is decided", () => {
    expect(currentStep(staffLeaveRecord({ status: "approved" }))).toBeNull();
  });
});

describe("statusFilterToStaffStatus", () => {
  it("reads all as no filter", () => {
    expect(statusFilterToStaffStatus("all")).toBeUndefined();
    expect(statusFilterToStaffStatus("pending")).toBe("pending");
  });
});

describe("isStaffApplicable", () => {
  it.each([
    ["staff", true],
    ["both", true],
    ["student", false],
  ] as const)("reads a %s type as %s", (appliesTo, expected) => {
    expect(isStaffApplicable({ applies_to: appliesTo })).toBe(expected);
  });
});
