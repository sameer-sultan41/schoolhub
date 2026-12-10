import { leaveBalance } from "@/test-fixtures/hr-leave";

import { currentYearBalances } from "../leave-balances-helper";

const thisYear = leaveBalance();
const lastYear = leaveBalance({
  id: "last",
  period_start: "2025-08-01",
  period_end: "2026-07-31",
});

describe("currentYearBalances", () => {
  it("keeps the rows of the leave year that holds today", () => {
    expect(currentYearBalances([thisYear, lastYear], "2026-12-11")).toEqual([thisYear]);
  });

  it("counts the first and last day of a year as inside it", () => {
    expect(currentYearBalances([thisYear, lastYear], "2026-08-01")).toEqual([thisYear]);
    expect(currentYearBalances([thisYear, lastYear], "2026-07-31")).toEqual([lastYear]);
  });

  it("falls back to the newest year when none holds today", () => {
    expect(currentYearBalances([lastYear, thisYear], "2027-09-01")).toEqual([thisYear]);
  });

  it("is empty with no balances", () => {
    expect(currentYearBalances([], "2026-12-11")).toEqual([]);
  });
});
