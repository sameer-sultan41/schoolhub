import { ApiError } from "@schoolhub/api-client";

/** Whether a read that named no session was refused because the school has no current one
 * (`_resolve_session` in `apps/api/apps/timetable/slots/viewset.py`). */
export function isNoCurrentSession(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.code === "domain_rule_violation" &&
    error.fieldErrors()["academic_session_id"] !== undefined
  );
}
