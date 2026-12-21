import type { PermissionKey } from "@schoolhub/types";
import { expect, test } from "@/fixtures";
import { buildRole, buildUser, uuid } from "@/data/factories";
import { isApiCall } from "@/lib/request-matchers";
import {
  buildHrSettings,
  buildLeaveBalance,
  buildLeaveType,
  type HrConfigOptions,
  HrConfigStore,
  hrConfigModule,
  jobsModule,
  type MockApi,
  YEAR_CLOSE_DEFERRED,
  YEAR_CLOSE_JOB_ID,
} from "@/mocks";

/**
 * HR's leave configuration against a stubbed API: a balance is adjusted only with a reason (never
 * one's own) and the change shows in its history; a year close with no next session says it was
 * deferred; a policy's own chain posts its role step by role id; the leave year is locked once
 * balances exist. The stub (`hrConfigModule`) answers as the server does; whether the server
 * agrees is the Django suite's job (`apps/hr_leave/`).
 */

const HR_CONFIG_PERMISSIONS: PermissionKey[] = [
  "hr.leave-balance.update",
  "hr.leave-type.view",
  "hr.leave-policy.view",
  "hr.leave-policy.create",
  "hr.leave-policy.update",
  "hr.settings.update",
  "school.settings.update",
];

const hr = buildUser({
  id: uuid(),
  full_name: "Sana Malik",
  permissions: HR_CONFIG_PERMISSIONS,
  roles: [buildRole({ slug: "hr_staff", name: "HR Staff", scope: "all" })],
});

const ADJUST_PATH = /\/leave-balances\/[^/]+:adjust$/;
const YEAR_CLOSE_PATH = /\/leave-balances:year-close$/;
const POLICIES_PATH = /\/leave-policies$/;
const SETTINGS_PATH = /\/hr-settings$/;

function stubConfig(mockApi: MockApi, options: Omit<HrConfigOptions, "user">) {
  const store = new HrConfigStore({ user: hr, ...options });
  mockApi.use(hrConfigModule(store));
  return store;
}

test.use({ authUser: hr });

test("adjusts a balance only with a reason, never HR's own, and lists the change", async ({
  page,
  mockApi,
  hrBalancesPage,
  signedIn: _signedIn,
}) => {
  const hina = buildLeaveBalance({ staff_name: "Hina Aslam" });
  const own = buildLeaveBalance({ staff_name: "Sana Malik", staff_user_id: hr.id });
  stubConfig(mockApi, { balances: [hina, own] });

  await hrBalancesPage.goto();
  await expect(hrBalancesPage.adjust("Sana Malik")).toBeDisabled();

  await hrBalancesPage.adjust("Hina Aslam").click();
  const dialog = hrBalancesPage.dialog("Adjust Hina Aslam's Annual leave");
  await dialog.getByRole("textbox", { name: "Change (days)" }).fill("1.5");
  await dialog.getByRole("button", { name: "Adjust balance", exact: true }).click();
  await expect(dialog.getByText("Give a reason for the change.")).toBeVisible();

  await dialog.getByRole("textbox", { name: "Reason" }).fill("Opening balance");
  const adjusted = page.waitForRequest((request) => isApiCall(request, "POST", ADJUST_PATH));
  await dialog.getByRole("button", { name: "Adjust balance", exact: true }).click();
  expect((await adjusted).postDataJSON()).toEqual({ delta: "1.5", reason: "Opening balance" });
  await expect(dialog).toBeHidden();

  await hrBalancesPage.history("Hina Aslam").click();
  const history = hrBalancesPage.dialog("Adjustments to Hina Aslam's Annual leave");
  await expect(history.getByText("1.5 days by Sana Malik")).toBeVisible();
  await expect(history.getByText("Opening balance")).toBeVisible();
});

test("a year close with no next session says it was deferred", async ({
  page,
  mockApi,
  hrBalancesPage,
  signedIn: _signedIn,
}) => {
  stubConfig(mockApi, { balances: [buildLeaveBalance()] });
  mockApi.use(jobsModule({ jobs: { [YEAR_CLOSE_JOB_ID]: [YEAR_CLOSE_DEFERRED] } }));

  await hrBalancesPage.goto();
  await hrBalancesPage.closeYear.click();
  const dialog = hrBalancesPage.dialog("Close a leave year");
  await dialog.getByLabel("Last day of the leave year").fill("2026-12-31");
  const started = page.waitForRequest((request) => isApiCall(request, "POST", YEAR_CLOSE_PATH));
  await dialog.getByRole("button", { name: "Close year", exact: true }).click();

  expect((await started).postDataJSON()).toEqual({ year_end: "2026-12-31" });
  await expect(dialog.getByText("Year close deferred")).toBeVisible();
  await expect(dialog.getByText(/The next academic session hasn't been created yet/)).toBeVisible();
});

test("a policy's own chain posts its role step by the role's id", async ({
  page,
  mockApi,
  hrLeavePoliciesPage,
  signedIn: _signedIn,
}) => {
  const annual = buildLeaveType({ name: "Annual leave", code: "ANNUAL", applies_to: "staff" });
  const principal = { id: uuid(), name: "Principal" };
  stubConfig(mockApi, { leaveTypes: [annual], roles: [principal] });

  await hrLeavePoliciesPage.goto();
  await hrLeavePoliciesPage.add.click();
  const dialog = hrLeavePoliciesPage.dialog("Add leave policy");
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Support staff leave");
  await hrLeavePoliciesPage.pick(dialog, "Leave type", "Annual leave");
  await dialog.getByRole("textbox", { name: "Days per year" }).fill("10");
  await dialog.getByRole("switch", { name: "Use the school's approval chain" }).click();
  await dialog.getByRole("button", { name: "Add step", exact: true }).click();
  await hrLeavePoliciesPage.pick(dialog, "Step 1 role", "Principal");

  const created = page.waitForRequest((request) => isApiCall(request, "POST", POLICIES_PATH));
  await dialog.getByRole("button", { name: "Save", exact: true }).click();

  expect((await created).postDataJSON()).toMatchObject({
    leave_type_id: annual.id,
    approval_chain: [{ kind: "role", role_id: principal.id }],
  });
  await expect(dialog).toBeHidden();
});

test("locks the leave year once balances exist, and still saves the rest", async ({
  page,
  mockApi,
  hrSettingsPage,
  signedIn: _signedIn,
}) => {
  stubConfig(mockApi, { settings: buildHrSettings({ leave_year_locked: true }) });

  await hrSettingsPage.goto();
  await expect(
    page.getByText(
      "The leave year rule is fixed once leave balances exist. Contact support to change it.",
    ),
  ).toBeVisible();
  await expect(hrSettingsPage.leaveYearBasis).toBeDisabled();

  await hrSettingsPage.escalationDays.fill("5");
  const saved = page.waitForRequest((request) => isApiCall(request, "PATCH", SETTINGS_PATH));
  await hrSettingsPage.save.click();
  expect((await saved).postDataJSON()).toMatchObject({
    leave_year: { basis: "fiscal", start_month: 7 },
    escalation_days: 5,
  });
});
