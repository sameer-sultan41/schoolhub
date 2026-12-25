import { collectNumberedPages } from "@schoolhub/api-client";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { MAX_PAGE_SIZE } from "@/services/modules/staff/staff-constant";
import type {
  AssignableRole,
  RoleScopeInput,
  StaffRole,
  StaffRoleGrantInput,
} from "./staff-roles-type";

/** A staff member's roles (ADR-0061), reached through `Services.staffRoles.*`. */

/** Every role the school may give its staff, by name; an empty `grantable_scopes` means this
 * caller may not give it. */
export async function fetchAssignableRoles(): Promise<AssignableRole[]> {
  return collectNumberedPages<AssignableRole>(apiClient, endpoints.staffRoles.assignable, {
    query: { page_size: MAX_PAGE_SIZE },
  });
}

/** The roles one staff member holds, oldest first; none when they have no account. */
export async function fetchStaffRoles(staffId: string): Promise<StaffRole[]> {
  return collectNumberedPages<StaffRole>(apiClient, endpoints.staffRoles.list(staffId), {
    query: { page_size: MAX_PAGE_SIZE },
  });
}

export async function giveStaffRole(
  staffId: string,
  input: StaffRoleGrantInput,
): Promise<StaffRole> {
  const { data } = await apiClient.post<StaffRole>(endpoints.staffRoles.list(staffId), input);
  return data;
}

export async function changeStaffRoleScope(
  staffId: string,
  assignmentId: string,
  input: RoleScopeInput,
): Promise<StaffRole> {
  const { data } = await apiClient.patch<StaffRole>(
    endpoints.staffRoles.detail(staffId, assignmentId),
    input,
  );
  return data;
}

export async function removeStaffRole(staffId: string, assignmentId: string): Promise<void> {
  await apiClient.delete(endpoints.staffRoles.detail(staffId, assignmentId));
}
