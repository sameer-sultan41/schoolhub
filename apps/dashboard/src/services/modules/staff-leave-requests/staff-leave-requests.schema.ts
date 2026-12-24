import {
  createNewLeaveSchema,
  type NewLeaveFormValues,
} from "@/services/modules/leave-requests/leave-requests.schema";
import { STAFF_LEAVE_REASON_MAX_LENGTH } from "./staff-leave-requests-constant";

/**
 * A staff member's own request: the same rules as a guardian's (§11), with the staff
 * serializer's longer reason. One schema, so the two forms cannot drift.
 */
export function createStaffLeaveSchema(messages: Parameters<typeof createNewLeaveSchema>[0]) {
  return createNewLeaveSchema(messages, STAFF_LEAVE_REASON_MAX_LENGTH);
}

export type StaffLeaveFormValues = NewLeaveFormValues;
