/**
 * The hr-leave paths (`apps/api/apps/hr_leave`), spread into `endpoints` (`./endpoints`); split
 * out so that file stays under the 400-line cap. Decisions and HR overrides are colon-actions on
 * the row; `:bulk-approve` and `:year-close` are ones on the collection.
 */

/** The row-level colon-actions an approver or HR takes on a staff leave request. */
export type StaffLeaveRequestAction =
  "approve" | "reject" | "reassign" | "decide-as-admin" | "revoke";

export const hrEndpoints = {
  /** `/staff-leave-requests` (attendance keeps `/leave-requests` for students). */
  staffLeaveRequests: {
    list: "/staff-leave-requests",
    detail: (id: string) => `/staff-leave-requests/${id}`,
    action: (id: string, action: StaffLeaveRequestAction) =>
      `/staff-leave-requests/${id}:${action}`,
    bulkApprove: "/staff-leave-requests:bulk-approve",
    /** The requester's own withdrawal, before the leave starts. */
    cancel: (id: string) => `/staff-leave-requests/${id}:cancel`,
    attachmentDownload: (id: string) => `/staff-leave-requests/${id}/attachment:download`,
  },
  /** One leave type, for HR's writes; the list is `endpoints.leaveTypes.list`. */
  leaveType: {
    detail: (id: string) => `/leave-types/${id}`,
  },
  /** `/leave-policies`: quota, accrual, carry-forward and the approval chain per leave type. */
  leavePolicies: {
    list: "/leave-policies",
    detail: (id: string) => `/leave-policies/${id}`,
    approverRoles: "/leave-policies/approver-roles",
  },
  /** `/leave-balances`: one balance per staff member, leave type and leave year. */
  leaveBalances: {
    list: "/leave-balances",
    detail: (id: string) => `/leave-balances/${id}`,
    adjust: (id: string) => `/leave-balances/${id}:adjust`,
    adjustments: (id: string) => `/leave-balances/${id}/adjustments`,
    yearClose: "/leave-balances:year-close",
  },
  /** `/hr-settings`: one row per school, so its detail path has no id. */
  hrSettings: {
    detail: "/hr-settings",
  },
  /** `/hr-reports/{kind}`: run inline (or a `202` job), export as a job, or summarise (AI). */
  hrReports: {
    run: (kind: string) => `/hr-reports/${kind}`,
    export: (kind: string) => `/hr-reports/${kind}:export`,
    summarize: (kind: string) => `/hr-reports/${kind}:summarize`,
    exportDownload: (jobId: string) => `/hr-report-exports/${jobId}:download`,
  },
  lopSummary: "/lop-summary",
  /** AI-HRL-01's advisory flags. */
  hrAnomalies: "/hr-anomalies",
  staffHistory: (staffId: string) => `/staff/${staffId}/history`,
} as const;
