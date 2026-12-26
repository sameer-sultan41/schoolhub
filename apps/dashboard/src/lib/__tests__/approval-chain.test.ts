import {
  canMoveChainStep,
  chainKindsAt,
  chainProblem,
  type ChainStepFormValue,
} from "../approval-chain";

const step = (kind: ChainStepFormValue["kind"], role_id = ""): ChainStepFormValue => ({
  kind,
  role_id,
});

describe("approval-chain", () => {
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

  it("offers reports_to to no step where the subject has no manager", () => {
    expect(chainKindsAt(0, { allowReportsTo: false })).toEqual(["role", "any"]);
    expect(chainKindsAt(1, { allowReportsTo: false })).toEqual(["role", "any"]);
  });

  it("refuses a stored reports_to anywhere where the subject has no manager", () => {
    const rules = { allowReportsTo: false };
    expect(chainProblem([step("reports_to"), step("any")], rules)).toBe("reportsToNotAllowed");
    expect(chainProblem([step("any"), step("reports_to")], rules)).toBe("reportsToNotAllowed");
    expect(chainProblem([step("role", "r1"), step("any")], rules)).toBeNull();
  });
});
