/**
 * The attendance module's own paths (`apps/api/apps/attendance/urls.py`), spread into `endpoints`;
 * a file of their own keeps `endpoints.ts` under the line cap.
 */
export const attendanceEndpoints = {
  /** `GET/PATCH /attendance-settings` (`apps/api/apps/attendance/urls.py`): one row per tenant. */
  attendanceSettings: {
    detail: "/attendance-settings",
  },
  /** `apps/api/apps/attendance/urls.py`: `:bulk-mark` is a colon-action on the collection. */
  studentAttendance: {
    list: "/student-attendance",
    register: "/student-attendance/register",
    myRegisters: "/student-attendance/my-registers",
    bulkMark: "/student-attendance:bulk-mark",
    /** `POST` (multipart) -> `202` + job: §9's historical import. */
    imports: "/student-attendance-imports",
  },
  /** `GET` runs a report (rows inline, or `202` + job when large); `POST` exports it as a job. */
  attendanceReports: {
    summary: "/reports/attendance-summary",
    exportDownload: (jobId: string) => `/attendance-report-exports/${jobId}:download`,
  },
  /** `apps/api/apps/attendance/urls.py`: the register is routed before the router; check-out
   * is a colon-action on the row. */
  staffAttendance: {
    list: "/staff-attendance",
    register: "/staff-attendance/register",
    checkOut: (id: string) => `/staff-attendance/${id}:check-out`,
  },
  /** `apps/api/apps/attendance/urls.py`: approve and reject are colon-actions on the row. */
  attendanceCorrections: {
    list: "/attendance-corrections",
    action: (id: string, action: "approve" | "reject") => `/attendance-corrections/${id}:${action}`,
  },
  /** A locked day's register, sent for approval; `:cancel` is the sender's withdrawal. */
  lateRegisters: {
    list: "/late-registers",
    detail: (id: string) => `/late-registers/${id}`,
    action: (id: string, action: "approve" | "reject" | "cancel") =>
      `/late-registers/${id}:${action}`,
  },
};
