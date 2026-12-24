import { ApiError } from "@schoolhub/api-client";

import {
  buildAdjustmentInput,
  isDecidableBy,
  mapAdjustmentErrors,
  previewBalance,
  resultingBalances,
  toAdjustmentFilterQuery,
} from "../stock-adjustments-helper";
import {
  ADJUSTED_CAMPUS_ID,
  ADJUSTED_ITEM_ID,
  ADJUSTMENT_ID,
  adjustmentRecord,
} from "./stock-adjustments-fixtures";

const FORM = { stock_item_id: ADJUSTED_ITEM_ID, quantity: "2.5", reason: " Broken " };

describe("stock adjustment helpers", () => {
  it.each([
    ["increase", "adjustment", "2.50"],
    ["decrease", "adjustment", "-2.50"],
    ["write_off", "write_off", "-2.50"],
  ] as const)("sends the amount typed for %s with its sign", (change, kind, delta) => {
    expect(buildAdjustmentInput({ ...FORM, change })).toEqual({
      stock_item_id: ADJUSTED_ITEM_ID,
      kind,
      quantity_delta: delta,
      reason: "Broken",
    });
  });

  it("refuses to build a body without a change", () => {
    expect(() => buildAdjustmentInput({ ...FORM, change: "" })).toThrow("needs a change");
  });

  it("previews the balance once both parts are there", () => {
    expect(previewBalance("20.00", "write_off", "3.5")).toBe("16.50");
    expect(previewBalance("20.00", "", "3.5")).toBeNull();
    expect(previewBalance("20.00", "increase", "abc")).toBeNull();
  });

  it("adds the other pending adjustments to the second balance only", () => {
    const others = [
      adjustmentRecord({ quantity_delta: "-1.25" }),
      adjustmentRecord({ quantity_delta: "4.00" }),
    ];
    expect(resultingBalances(adjustmentRecord(), others)).toEqual({
      current: "20.00",
      after: "16.50",
      afterAll: "19.25",
    });
  });

  it("lets anyone but the requester decide a pending one", () => {
    expect(isDecidableBy(adjustmentRecord(), "user-1")).toBe(true);
    expect(isDecidableBy(adjustmentRecord(), "user-2")).toBe(false);
    expect(isDecidableBy(adjustmentRecord(), undefined)).toBe(false);
    expect(isDecidableBy(adjustmentRecord({ status: "approved" }), "user-1")).toBe(false);
  });

  it("reads the URL filters", () => {
    expect(
      toAdjustmentFilterQuery({
        status: "pending",
        kind: "write_off",
        campus: ADJUSTED_CAMPUS_ID,
        audit: ADJUSTMENT_ID,
      }),
    ).toEqual({
      status: "pending",
      kind: "write_off",
      campusId: ADJUSTED_CAMPUS_ID,
      stockAuditId: ADJUSTMENT_ID,
    });
    expect(toAdjustmentFilterQuery({ status: "all", kind: "all", campus: "", audit: "" })).toEqual(
      {},
    );
  });

  it("names the form's own fields in a refusal", () => {
    const error = new ApiError({
      code: "domain_rule_violation",
      message: "refused",
      status: 422,
      url: "/stock-adjustments",
      details: [
        { field: "quantity_delta", issue: "Too small." },
        { field: "kind", issue: "Unknown." },
        { field: "reason", issue: "Give a reason." },
      ],
    });
    expect((mapAdjustmentErrors(error) as ApiError).fieldErrors()).toEqual({
      quantity: "Too small.",
      change: "Unknown.",
      reason: "Give a reason.",
    });
  });
});
