import type { PermissionKey } from "@schoolhub/types";

/** The key every reporting screen needs. A report also needs its own module's keys, which the
 * server checks and answers in `can_export`. */
export const REPORT_RUN_KEY: PermissionKey = "reports.report.run";
