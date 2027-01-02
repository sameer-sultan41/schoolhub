import type { PermissionKey } from "@schoolhub/types";

/** The key every reporting screen needs. A report also needs its own module's keys, which the
 * server checks and answers in `can_export`. */
export const REPORT_RUN_KEY: PermissionKey = "reports.report.run";
export const REPORT_EXPORT_KEY: PermissionKey = "reports.report.export";
/** The figures on the home page. */
export const REPORT_DASHBOARD_KEY: PermissionKey = "reports.dashboard.view";
/** Asking for a report in everyday words; the school also needs the feature turned on. */
export const REPORT_QUESTION_KEY: PermissionKey = "reports.nl-query.query";

/** They reach the holder's own saved reports; a shared one can only be opened and copied. */
export const SAVED_REPORT_KEYS = {
  view: "reports.saved-report.view",
  create: "reports.saved-report.create",
  update: "reports.saved-report.update",
  delete: "reports.saved-report.delete",
} as const satisfies Record<string, PermissionKey>;

/** They reach the holder's own schedules; `oversee` also reads and pauses everyone's, and
 * deletes one its owner cannot use any more. */
export const REPORT_SCHEDULE_KEYS = {
  view: "reports.report-schedule.view",
  create: "reports.report-schedule.create",
  update: "reports.report-schedule.update",
  delete: "reports.report-schedule.delete",
  oversee: "reports.report-schedule.oversee",
} as const satisfies Record<string, PermissionKey>;
