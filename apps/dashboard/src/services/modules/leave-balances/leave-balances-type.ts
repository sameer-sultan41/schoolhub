import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shape (ADR-0017): one staff member's balance for one type and leave year. */
export type LeaveBalanceRecord = ApiSchemas["LeaveBalance"];

/** The balance list's filters (hr-leave.md §16). Staff without `hr.leave-balance.update` are
 * narrowed to their own by the server whatever is sent. */
export interface LeaveBalancesQuery {
  staffId?: string;
  leaveTypeId?: string;
  /** The calendar year the leave year starts in (2026 for a 2026-27 session). */
  year?: number;
  /** Only the caller's own balances (`mine=true`), as My leave shows them. */
  mine?: boolean;
}
