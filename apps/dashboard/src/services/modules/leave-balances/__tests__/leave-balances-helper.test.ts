import { buildUser } from "@/test-utils";
import { isOwnBalance, recentLeaveYears, toYearCloseResult } from "../leave-balances-helper";
import type { LeaveBalanceRecord } from "../leave-balances-type";
import { createAdjustBalanceSchema } from "../leave-balances.schema";

const balance = (staffUserId: string | null) =>
  ({ id: "b1", staff_user_id: staffUserId }) as LeaveBalanceRecord;

describe("leave-balances-helper", () => {
  it("knows the viewer's own balance by the staff member's user", () => {
    const user = buildUser([]);
    expect(isOwnBalance(balance(user.id), user)).toBe(true);
    expect(isOwnBalance(balance("someone-else"), user)).toBe(false);
    expect(isOwnBalance(balance(null), user)).toBe(false);
    expect(isOwnBalance(balance(user.id), undefined)).toBe(false);
  });

  it("offers next year and the five before it, newest first", () => {
    expect(recentLeaveYears(2026)).toEqual([2027, 2026, 2025, 2024, 2023, 2022]);
  });

  it("reads a finished year close's result, and nothing that is not one", () => {
    expect(
      toYearCloseResult({
        closed: 3,
        carried_total: "4.5",
        deferred_reason: null,
        failed: 0,
        overdrawn: [],
      }),
    ).toEqual({ closed: 3, carried_total: "4.5", deferred_reason: null, failed: 0, overdrawn: [] });
    expect(toYearCloseResult({ closed: 0, deferred_reason: "no_next_session" })).toMatchObject({
      deferred_reason: "no_next_session",
      carried_total: "0",
    });
    expect(toYearCloseResult(null)).toBeNull();
    expect(toYearCloseResult({ rows: 1 })).toBeNull();
  });

  it("accepts a signed change in whole or half days, never zero", () => {
    const schema = createAdjustBalanceSchema({ delta: "delta", reason: "reason" });
    const delta = (value: string) => schema.safeParse({ delta: value, reason: "Why" }).success;
    expect(delta("2")).toBe(true);
    expect(delta("-1.5")).toBe(true);
    expect(delta("0")).toBe(false);
    expect(delta("1.25")).toBe(false);
    expect(delta("abc")).toBe(false);
  });
});
