import type { PermissionKey } from "@schoolhub/types";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";

import {
  Services,
  type ApproverRoleRecord,
  type HrSettings,
  type LeaveBalanceAdjustmentRecord,
  type LeaveBalanceRecord,
  type LeavePolicyRecord,
} from "@/services";
import { leaveType } from "@/services/modules/leave-requests/__tests__/leave-requests-fixtures";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";

/** Shared setup for the HR configuration tests; each file keeps its own `jest.mock` calls. */

export { cursorPage, mocked, numberedPage, rowOf } from "@/test-fixtures/list-screen";

/** Opens `combobox` (already scoped, e.g. to a dialog) and picks `option` from its list. */
export async function choose(
  user: ReturnType<typeof userEvent.setup>,
  combobox: HTMLElement,
  option: string,
) {
  await user.click(combobox);
  await user.click(await screen.findByRole("option", { name: option }));
}

/** `buildUser`'s id: a balance with this `staff_user_id` is the viewer's own. */
export const VIEWER_USER_ID = "user-1";
export const ROLE_ID = "77777777-aaaa-4bbb-8ccc-000000000001";

export const fetchBalancePage = mocked(Services.leaveBalances.fetchLeaveBalancePage);
export const adjustBalance = mocked(Services.leaveBalances.adjustLeaveBalance);
export const fetchAdjustments = mocked(Services.leaveBalances.fetchLeaveBalanceAdjustments);
export const startYearClose = mocked(Services.leaveBalances.startYearClose);
export const fetchJob = mocked(Services.jobs.fetchJob);
export const fetchSettings = mocked(Services.hrSettings.fetchHrSettings);
export const updateSettings = mocked(Services.hrSettings.updateHrSettings);
export const fetchRoles = mocked(Services.leavePolicies.fetchApproverRoles);
export const fetchPolicyPage = mocked(Services.leavePolicies.fetchLeavePolicyPage);
export const createPolicy = mocked(Services.leavePolicies.createLeavePolicy);
export const fetchTypePage = mocked(Services.leaveTypes.fetchLeaveTypePage);
export const createType = mocked(Services.leaveTypes.createLeaveType);
export const updateType = mocked(Services.leaveTypes.updateLeaveType);

export function asUser(keys: PermissionKey[]) {
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser(keys));
}

export function balance(overrides: Partial<LeaveBalanceRecord> = {}): LeaveBalanceRecord {
  return {
    id: "bal-1",
    staff_id: "staff-1",
    staff_name: "Hina Aslam",
    staff_user_id: "user-2",
    leave_type_id: "type-1",
    leave_type_name: "Annual leave",
    leave_policy_id: "policy-1",
    period_start: "2026-01-01",
    period_end: "2026-12-31",
    entitled_days: "12.0",
    carried_forward_days: "0.0",
    adjustment_days: "0.0",
    used_days: "2.0",
    pending_days: "0.0",
    available_days: 10,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

export function adjustment(
  overrides: Partial<LeaveBalanceAdjustmentRecord> = {},
): LeaveBalanceAdjustmentRecord {
  return {
    id: "audit-1",
    created_at: "2026-03-01T09:00:00Z",
    actor_id: "user-9",
    actor_name: "Omar Raza",
    delta: "2.0",
    reason: "Opening balance",
    adjustment_days_before: "0.0",
    adjustment_days_after: "2.0",
    entitled_days_before: "12.0",
    entitled_days_after: "14.0",
    ...overrides,
  };
}

export function settings(overrides: Partial<HrSettings> = {}): HrSettings {
  return {
    leave_year: { basis: "fiscal", start_month: 7 },
    default_leave_approval_chain: [{ kind: "any" }],
    escalation_days: 3,
    coverage_min_ratio: 0.5,
    anomaly_rules: {},
    leave_year_locked: false,
    ...overrides,
  };
}

export const ROLES: ApproverRoleRecord[] = [{ id: ROLE_ID, name: "Principal" }];

export function policy(overrides: Partial<LeavePolicyRecord> = {}): LeavePolicyRecord {
  return {
    id: "policy-1",
    leave_type_id: "type-1",
    leave_type_name: "Annual leave",
    name: "Teachers' annual leave",
    annual_quota_days: "12.0",
    accrual_frequency: "annual",
    carry_forward_max_days: "5.0",
    min_notice_days: 2,
    applicability: null,
    effective_from: "2026-01-01",
    effective_to: null,
    approval_chain: null,
    effective_approval_chain: [{ kind: "any" }],
    is_active: true,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

export const annualType = () =>
  leaveType({ id: "type-1", name: "Annual leave", code: "ANNUAL", applies_to: "staff" });

/** The `beforeEach` of every configuration test: empty reference data, the roles, at `url`. */
export function stubConfig(url: string) {
  jest.clearAllMocks();
  setUrl(url);
  mocked(Services.leaveRequests.fetchLeaveTypes).mockResolvedValue([annualType()]);
  mocked(Services.dashboard.fetchCampuses).mockResolvedValue([]);
  mocked(Services.dashboard.fetchDepartments).mockResolvedValue([]);
  mocked(Services.dashboard.fetchDesignations).mockResolvedValue([]);
  fetchRoles.mockResolvedValue(ROLES);
  fetchAdjustments.mockResolvedValue(numberedPage([]));
}

/** Renders `ui` once the viewer's permissions are known; hands back the user-event. */
export async function renderScreen(ui: ReactElement) {
  const rendered = renderWithClient(
    <>
      <UserLoaded />
      {ui}
    </>,
  );
  await screen.findByText(USER_LOADED);
  return { user: userEvent.setup(), queryClient: rendered.queryClient };
}
