import {
  createLeaveType,
  deleteLeaveType,
  fetchLeaveTypePage,
  updateLeaveType,
} from "./leave-types-service";

export const LeaveTypesService = {
  fetchLeaveTypePage,
  createLeaveType,
  updateLeaveType,
  deleteLeaveType,
};
export type { LeaveAppliesTo, LeaveTypeInput, LeaveTypePageQuery } from "./leave-types-type";
