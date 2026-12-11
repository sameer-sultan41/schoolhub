/**
 * The hr-leave paths (`apps/api/apps/hr_leave`), spread into `endpoints` (`./endpoints`); split
 * out so that file stays under the 400-line cap. Decisions and HR overrides are colon-actions on
 * the row; `:bulk-approve` is one on the collection.
 */

/** The row-level colon-actions an approver or HR takes on a staff leave request. */
export type StaffLeaveRequestAction = "approve" | "reject" | "reassign" | "decide-as-admin";

export const hrEndpoints = {
  /** `/staff-leave-requests` (attendance keeps `/leave-requests` for students). */
  staffLeaveRequests: {
    list: "/staff-leave-requests",
    detail: (id: string) => `/staff-leave-requests/${id}`,
    action: (id: string, action: StaffLeaveRequestAction) =>
      `/staff-leave-requests/${id}:${action}`,
    bulkApprove: "/staff-leave-requests:bulk-approve",
  },
  /** `/leave-balances`: one balance per staff member, leave type and leave year. */
  leaveBalances: {
    detail: (id: string) => `/leave-balances/${id}`,
  },
} as const;
