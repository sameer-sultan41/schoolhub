import type { PermissionKey } from "@schoolhub/types";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import {
  queuedLeaveRecord,
  secondQueuedLeaveRecord,
  staffLeavePage,
} from "@/test-fixtures/hr-leave";
import { lastArg, mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";

import { ApprovalsTable } from "../approvals-table";

/** Shared setup for the Approvals tests; each file keeps its own `jest.mock` calls (hoisting). */

export { rowOf } from "@/test-fixtures/list-screen";

export const fetchPage = mocked(Services.staffLeaveRequests.fetchStaffLeavePage);
export const fetchDetail = mocked(Services.staffLeaveRequests.fetchStaffLeaveRequest);
export const decide = mocked(Services.staffLeaveRequests.decideStaffLeave);
export const bulkApprove = mocked(Services.staffLeaveRequests.bulkApproveStaffLeave);
export const reassign = mocked(Services.staffLeaveRequests.reassignStaffLeave);
export const decideAsAdmin = mocked(Services.staffLeaveRequests.decideStaffLeaveAsAdmin);
export const revoke = mocked(Services.staffLeaveRequests.revokeStaffLeave);
export const fetchBalance = mocked(Services.leaveBalances.fetchLeaveBalance);
export const fetchStaff = mocked(Services.staff.fetchStaffPage);
export const searchAccounts = mocked(Services.staff.searchStaffAccounts);

/** A manager who decides with `hr.leave-request.create` alone (a `reports_to` step). */
export const MANAGER_KEYS: PermissionKey[] = ["hr.leave-request.create"];
/** HR: the wide read, the override and the wide balance read. */
export const HR_KEYS: PermissionKey[] = [
  "hr.leave-request.create",
  "hr.leave-request.approve",
  "hr.leave-request.view",
  "hr.leave-request.manage",
  "hr.leave-balance.update",
];

export function asUser(keys: PermissionKey[]) {
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser(keys));
}

/** The `beforeEach` of every Approvals test: a manager, two requests waiting on them. */
export function stubApprovals() {
  jest.clearAllMocks();
  setUrl("/hr/approvals");
  asUser(MANAGER_KEYS);
  fetchPage.mockResolvedValue(staffLeavePage([queuedLeaveRecord(), secondQueuedLeaveRecord()]));
  fetchDetail.mockImplementation((id) =>
    Promise.resolve(
      id === queuedLeaveRecord().id ? queuedLeaveRecord() : secondQueuedLeaveRecord(),
    ),
  );
}

/** Renders the queue; hands back the user-event and the `QueryClient`, to spy on its cache. */
export async function renderApprovalsWithClient() {
  const { queryClient } = renderWithClient(
    <>
      <UserLoaded />
      <ApprovalsTable />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return { user: userEvent.setup(), queryClient };
}

export async function renderApprovals() {
  return (await renderApprovalsWithClient()).user;
}

export const lastQuery = () => lastArg(fetchPage);
