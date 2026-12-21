import {
  buildLeavePolicyInput,
  canMoveChainStep,
  chainKindsAt,
  chainProblem,
  leavePolicyToFormValues,
  toLeavePolicyQueryParams,
} from "../leave-policies-helper";
import type { ChainStepFormValue, LeavePolicyRecord } from "../leave-policies-type";
import { createLeavePolicyFormSchema } from "../leave-policies.schema";

const step = (kind: ChainStepFormValue["kind"], role_id = ""): ChainStepFormValue => ({
  kind,
  role_id,
});
const MESSAGES = {
  required: "required",
  halfDays: "halfDays",
  wholeNumber: "wholeNumber",
  endBeforeStart: "endBeforeStart",
  chain: "chain",
};

describe("leave-policies-helper", () => {
  it("offers reports_to only to the first step", () => {
    expect(chainKindsAt(0)).toContain("reports_to");
    expect(chainKindsAt(1)).not.toContain("reports_to");
    expect(chainKindsAt(1)).toEqual(["role", "any"]);
  });

  it("names what is wrong with a chain, mirroring the server's validator", () => {
    expect(chainProblem([])).toBe("empty");
    expect(chainProblem(Array.from({ length: 6 }, () => step("any")))).toBe("tooMany");
    expect(chainProblem([step("any"), step("reports_to")])).toBe("reportsToNotFirst");
    expect(chainProblem([step("reports_to"), step("role")])).toBe("roleMissing");
    expect(chainProblem([step("reports_to"), step("role", "r1"), step("any")])).toBeNull();
  });

  it("never lets a move put reports_to below the first step", () => {
    const steps = [step("reports_to"), step("role", "r1")];
    expect(canMoveChainStep(steps, 0, 1)).toBe(false);
    expect(canMoveChainStep(steps, 1, 0)).toBe(false);
    expect(canMoveChainStep([step("any"), step("role", "r1")], 0, 1)).toBe(true);
    expect(canMoveChainStep(steps, 1, 2)).toBe(false);
  });

  it("sends the list filters under the API's names", () => {
    expect(toLeavePolicyQueryParams({ cursor: "c2", search: "", leaveTypeId: "t1" })).toEqual({
      cursor: "c2",
      leave_type_id: "t1",
    });
  });

  it("builds a body with only the chosen dimensions, and null for the school chain", () => {
    const values = {
      ...leavePolicyToFormValues(undefined, "2026-04-01"),
      leave_type_id: "t1",
      name: "Casual",
      annual_quota_days: "12",
      staff_types: ["teaching" as const],
    };

    expect(buildLeavePolicyInput(values)).toEqual({
      leave_type_id: "t1",
      name: "Casual",
      annual_quota_days: "12",
      accrual_frequency: "annual",
      carry_forward_max_days: "0",
      min_notice_days: 0,
      applicability: { staff_types: ["teaching"] },
      effective_from: "2026-04-01",
      effective_to: null,
      approval_chain: null,
      is_active: true,
    });
    expect(buildLeavePolicyInput({ ...values, staff_types: [] }).applicability).toBeNull();
  });

  it("sends the policy's own chain, a role id only on a role step", () => {
    const values = {
      ...leavePolicyToFormValues(undefined, "2026-04-01"),
      use_default_chain: false,
      approval_chain: [step("reports_to", "stale"), step("role", "r1")],
    };
    expect(buildLeavePolicyInput(values).approval_chain).toEqual([
      { kind: "reports_to" },
      { kind: "role", role_id: "r1" },
    ]);
  });

  it("starts an edit from the record, its own chain switched on", () => {
    const record = {
      id: "p1",
      leave_type_id: "t1",
      name: "Sick",
      annual_quota_days: "10.0",
      applicability: { campus_ids: ["c1"] },
      effective_from: "2026-01-01",
      effective_to: "2026-12-31",
      approval_chain: [{ kind: "any" }],
      effective_approval_chain: [{ kind: "any" }],
    } as LeavePolicyRecord;

    expect(leavePolicyToFormValues(record, "2026-06-01")).toMatchObject({
      campus_ids: ["c1"],
      effective_to: "2026-12-31",
      use_default_chain: false,
      approval_chain: [{ kind: "any", role_id: "" }],
    });
  });

  it("refuses an end before the start and a bad chain", () => {
    const schema = createLeavePolicyFormSchema(MESSAGES);
    const base = {
      ...leavePolicyToFormValues(undefined, "2026-04-01"),
      leave_type_id: "t1",
      name: "Casual",
      annual_quota_days: "12",
    };
    expect(schema.safeParse(base).success).toBe(true);
    expect(schema.safeParse({ ...base, annual_quota_days: "1.3" }).success).toBe(false);
    expect(schema.safeParse({ ...base, effective_to: "2026-03-01" }).success).toBe(false);
    expect(
      schema.safeParse({
        ...base,
        use_default_chain: false,
        approval_chain: [step("any"), step("reports_to")],
      }).success,
    ).toBe(false);
  });
});
