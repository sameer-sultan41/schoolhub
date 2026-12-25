import {
  changeStaffRoleScope,
  fetchAssignableRoles,
  fetchStaffRoles,
  giveStaffRole,
  removeStaffRole,
} from "./staff-roles-service";

export const StaffRolesService = {
  fetchAssignableRoles,
  fetchStaffRoles,
  giveStaffRole,
  changeStaffRoleScope,
  removeStaffRole,
};

export type { AssignableRole, StaffRole } from "./staff-roles-type";
