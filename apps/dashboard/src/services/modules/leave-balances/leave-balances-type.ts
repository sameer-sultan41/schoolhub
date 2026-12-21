import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017). */
export type LeaveBalanceRecord = ApiSchemas["LeaveBalance"];
export type LeaveBalanceAdjustmentRecord = ApiSchemas["LeaveBalanceAdjustment"];

/** The balance list's filters for My leave's one-page read (hr-leave.md §16). Staff without
 * `hr.leave-balance.update` are narrowed to their own by the server whatever is sent. */
export interface LeaveBalancesQuery {
  staffId?: string;
  leaveTypeId?: string;
  /** The calendar year the leave year starts in (2026 for a 2026-27 session). */
  year?: number;
  /** Only the caller's own balances (`mine=true`), as My leave shows them. */
  mine?: boolean;
}

/** One page of balances (`PageNumberPagination`): HR's wide read, narrowed by type and leave year. */
export interface LeaveBalancePageQuery {
  page?: number;
  pageSize?: number;
  ordering?: string;
  leaveType?: string;
  /** The calendar year the leave year starts in (2026 for a 2026-27 session). */
  year?: number;
}

/** One page of a balance's adjustment history (`PageNumberPagination`). */
export interface LeaveBalanceAdjustmentPageQuery {
  page?: number;
  pageSize?: number;
}

/** The body of `:adjust`: a signed change in half days, and why. */
export interface LeaveBalanceAdjustInput {
  delta: string;
  reason: string;
}

/** One balance the year close left the next year short on (`overdrawn`), never a name. */
export interface YearCloseOverdrawn {
  balance_id: string;
  leave_type_name: string;
  shortfall: string;
}

/** The finished `hr-leave.year-close` job's result (`year_close.py::YearCloseResult.as_payload`). */
export interface YearCloseResult {
  closed: number;
  carried_total: string;
  deferred_reason: string | null;
  failed: number;
  overdrawn: YearCloseOverdrawn[];
}
