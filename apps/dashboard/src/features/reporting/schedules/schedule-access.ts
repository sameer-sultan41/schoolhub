import type { AuthenticatedUser } from "@schoolhub/types";

import { REPORT_SCHEDULE_KEYS } from "@/features/reporting/reporting-permissions";
import { hasPermission } from "@/lib/permissions";
import type { ReportScheduleRecord } from "@/services";

export type ScheduleAction = "edit" | "pause" | "resume" | "delete";

/** What `user` may do with `schedule` as it is now. Only its owner changes, resumes or deletes it;
 * someone who oversees them can also pause it. The server decides again. */
export function scheduleActions(
  user: AuthenticatedUser | undefined,
  { is_own, is_active }: ReportScheduleRecord,
): Record<ScheduleAction, boolean> {
  const canUpdate = is_own && hasPermission(user, REPORT_SCHEDULE_KEYS.update);
  return {
    edit: canUpdate,
    pause: is_active && (canUpdate || hasPermission(user, REPORT_SCHEDULE_KEYS.oversee)),
    resume: !is_active && canUpdate,
    delete: is_own && hasPermission(user, REPORT_SCHEDULE_KEYS.delete),
  };
}
