import type { AuthenticatedUser } from "@schoolhub/types";

import { REPORT_SCHEDULE_KEYS } from "@/features/reporting/reporting-permissions";
import { hasPermission } from "@/lib/permissions";
import type { ReportScheduleRecord } from "@/services";

export type ScheduleAction = "edit" | "pause" | "resume" | "delete";

/** What `user` may do with `schedule` as it is now. Only its owner changes or resumes it;
 * someone who oversees them can also pause it, and delete it once its owner cannot use it. The
 * server decides again. */
export function scheduleActions(
  user: AuthenticatedUser | undefined,
  { is_own, is_active, owner_can_send }: ReportScheduleRecord,
): Record<ScheduleAction, boolean> {
  const canUpdate = is_own && hasPermission(user, REPORT_SCHEDULE_KEYS.update);
  const oversees = hasPermission(user, REPORT_SCHEDULE_KEYS.oversee);
  return {
    edit: canUpdate,
    pause: is_active && (canUpdate || oversees),
    resume: !is_active && canUpdate,
    delete: is_own ? hasPermission(user, REPORT_SCHEDULE_KEYS.delete) : oversees && !owner_can_send,
  };
}
