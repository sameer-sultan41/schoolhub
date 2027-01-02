/**
 * The transport paths (`apps/api/apps/transport`), spread into `endpoints` (`./endpoints`); split
 * out so that file stays small. Retire, allocate, reorder and the ride
 * changes are colon-actions on the row.
 */
export const transportEndpoints = {
  /** `/transport-settings`: one row per school, so its detail path has no id. */
  transportSettings: {
    detail: "/transport-settings",
    /** The active transport fee heads: a transport manager cannot read `/fee-heads`. */
    feeHeads: "/transport-settings/fee-heads",
    /** The active expense categories; empty while finance is off. */
    expenseCategories: "/transport-settings/expense-categories",
  },
  vehicles: {
    list: "/vehicles",
    detail: (id: string) => `/vehicles/${id}`,
    retire: (id: string) => `/vehicles/${id}:retire`,
    registrationFile: (id: string) => `/vehicles/${id}/registration-file:download`,
    insuranceFile: (id: string) => `/vehicles/${id}/insurance-file:download`,
  },
  /** `/drivers`: every transport record, so conductors and attendants too. */
  drivers: {
    list: "/drivers",
    detail: (id: string) => `/drivers/${id}`,
  },
  /** `/vehicle-maintenance`: a job is changed through its colon-actions. */
  vehicleMaintenance: {
    list: "/vehicle-maintenance",
    detail: (id: string) => `/vehicle-maintenance/${id}`,
    start: (id: string) => `/vehicle-maintenance/${id}:start`,
    complete: (id: string) => `/vehicle-maintenance/${id}:complete`,
    cancel: (id: string) => `/vehicle-maintenance/${id}:cancel`,
    correctOdometer: (id: string) => `/vehicle-maintenance/${id}:correct-odometer`,
    /** The active expense categories; empty while finance is off. */
    expenseCategories: "/vehicle-maintenance/expense-categories",
  },
  transportReports: {
    run: (kind: string) => `/transport-reports/${kind}`,
    export: (kind: string) => `/transport-reports/${kind}:export`,
    /** The only link to a report's file: `/files` answers 404 for it. */
    download: (jobId: string) => `/transport-reports/exports/${jobId}:download`,
    /** Counts, then bills, a month's riders no later run would; needs `fees.invoice.create`. */
    billNow: "/transport-reports/billing-reconciliation:bill-now",
  },
  transportRoutes: {
    list: "/routes",
    detail: (id: string) => `/routes/${id}`,
    allocate: (id: string) => `/routes/${id}:allocate`,
    /** Who rides one run of the route on a day, as rows or a PDF. */
    manifest: (id: string) => `/routes/${id}/manifest`,
    reportDelay: (id: string) => `/routes/${id}:report-delay`,
    reorderStops: (id: string) => `/routes/${id}:reorder-stops`,
  },
  routeStops: {
    list: (routeId: string) => `/routes/${routeId}/route-stops`,
    detail: (routeId: string, stopId: string) => `/routes/${routeId}/route-stops/${stopId}`,
  },
  /** `/student-transport-assignments`: a ride is made under its student, and changed on its own. */
  transportAssignments: {
    list: "/student-transport-assignments",
    detail: (id: string) => `/student-transport-assignments/${id}`,
    end: (id: string) => `/student-transport-assignments/${id}:end`,
    approve: (id: string) => `/student-transport-assignments/${id}:approve`,
    reject: (id: string) => `/student-transport-assignments/${id}:reject`,
    bulkAssign: "/student-transport-assignments:bulk-assign",
    copyRiders: "/student-transport-assignments:copy-riders",
    assign: (studentId: string) => `/students/${studentId}:assign-transport`,
  },
} as const;
