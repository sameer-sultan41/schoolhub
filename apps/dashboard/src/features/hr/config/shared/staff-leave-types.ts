import type { LeaveTypeRecord } from "@/services";

/** The types a staff policy or balance can name: `staff` or `both`, never a student-only type. */
export function staffLeaveTypes(types: readonly LeaveTypeRecord[] | undefined): LeaveTypeRecord[] {
  return (types ?? []).filter((type) => type.applies_to !== "student");
}
