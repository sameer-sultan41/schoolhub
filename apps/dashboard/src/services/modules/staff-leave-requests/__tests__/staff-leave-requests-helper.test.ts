import { staffLeaveRecord, staffStep } from "@/test-fixtures/hr-leave";

import {
  currentStep,
  isCancellable,
  isStaffApplicable,
  statusFilterToStaffStatus,
} from "../staff-leave-requests-helper";

const TODAY = "2099-03-09";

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
