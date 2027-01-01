import { expect, test } from "@/fixtures";
import { HR_STAFF_SELF_SERVICE_PERMISSIONS, buildRole, buildUser, uuid } from "@/data/factories";
import { isApiCall } from "@/lib/request-matchers";
import {
  HrLeaveStore,
  buildOwnLeaveBalance,
  buildOwnStaffLeaveRequest,
  buildStaffLeaveType,
  hrLeaveModule,
  shiftIsoDate,
  todayUtc,
  type HrLeaveOptions,
  type MockApi,
} from "@/mocks";

/**
 * `/hr/my-leave` against a stubbed API: a teacher reads their balance, requests leave over a
 * range (no half day offered) and is told the working days the server counted, cancels a request
 * before it starts and is offered no cancel on one that started, reads a request's approval
 * timeline, and the page fits a phone. The stub (`hrLeaveModule`) applies the rules the screen
 * leans on (L5); that a staff member reads only their own rows, and every rule of
 * `submit_staff_leave`, is the Django suite's job.
 */

const teacher = buildUser({
  id: uuid(),
  full_name: "Hina Khan",
  permissions: HR_STAFF_SELF_SERVICE_PERMISSIONS,
  roles: [buildRole({ slug: "teacher", name: "Teacher", scope: "assigned" })],
});

const SUBMIT_PATH = /\/staff-leave-requests$/;
const PHONE = { width: 390, height: 844 };

/** The next Monday after today: a Monday-to-Wednesday range is three working days. */
function nextMonday(): string {
  const today = todayUtc();
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  return shiftIsoDate(today, ((8 - weekday) % 7) + 7);
}

function stubHrLeave(mockApi: MockApi, options: HrLeaveOptions = {}): HrLeaveStore {
  const store = new HrLeaveStore(options);
  mockApi.use(hrLeaveModule(store));
  return store;
}

// The mocked school keeps UTC (`todayUtc`), so the browser does too.
test.use({ timezoneId: "UTC" });

test.describe("a teacher's own leave", () => {
  test.use({ authUser: teacher });

  test("requests leave over a range and is told the working days the server counted", async ({
    page,
    mockApi,
    hrMyLeavePage,
    signedIn: _signedIn,
  }) => {
    const store = stubHrLeave(mockApi);
    await hrMyLeavePage.goto();

    await expect(hrMyLeavePage.balance("Annual leave")).toContainText("12");
    await expect(hrMyLeavePage.balance("Annual leave")).toContainText("days available");

    await hrMyLeavePage.newRequest.click();
    await hrMyLeavePage.typeSelect.click();
    await hrMyLeavePage.option("Annual leave").click();
    const monday = nextMonday();
    await hrMyLeavePage.from.fill(monday);
    await hrMyLeavePage.to.fill(monday);
    // One date: a half day may be asked for.
    await expect(hrMyLeavePage.dayPart).toBeVisible();
    await hrMyLeavePage.to.fill(shiftIsoDate(monday, 2));
    // A range: the choice is gone.
    await expect(hrMyLeavePage.dayPart).toHaveCount(0);
    await hrMyLeavePage.reason.fill("Family wedding out of town");

    const sent = page.waitForRequest((r) => isApiCall(r, "POST", SUBMIT_PATH));
    await hrMyLeavePage.submit.click();

    expect((await sent).postDataJSON()).toEqual({
      leave_type_id: store.types[0]?.id,
      start_date: monday,
      end_date: shiftIsoDate(monday, 2),
      day_part: "full",
      reason: "Family wedding out of town",
    });
    await expect(page.getByText("Leave requested: 3 working days counted.")).toBeVisible();
    await expect(hrMyLeavePage.dialog).toHaveCount(0);
    await expect(hrMyLeavePage.row("Annual leave")).toContainText("Pending");
    // The balance is read again: three days are now held.
    await expect(hrMyLeavePage.balance("Annual leave")).toContainText("0 used, 3 pending, of 12");
  });

  test("cancels a request before it starts, and is offered no cancel once one started", async ({
    mockApi,
    hrMyLeavePage,
    signedIn: _signedIn,
  }) => {
    const annual = buildStaffLeaveType();
    const sick = buildStaffLeaveType({ name: "Sick leave", code: "SL" });
    const upcoming = buildOwnStaffLeaveRequest(annual, { reason: "Family wedding" });
    const started = buildOwnStaffLeaveRequest(sick, {
      reason: "Fever",
      start_date: shiftIsoDate(todayUtc(), -1),
      end_date: shiftIsoDate(todayUtc(), 1),
      days_count: "3.0",
    });
    stubHrLeave(mockApi, {
      types: [annual, sick],
      balances: [buildOwnLeaveBalance(annual), buildOwnLeaveBalance(sick)],
      requests: [upcoming, started],
    });
    await hrMyLeavePage.goto();

    await expect(hrMyLeavePage.row("Sick leave")).toContainText("Pending");
    await expect(hrMyLeavePage.rowAction("Sick leave", "Cancel")).toHaveCount(0);

    await hrMyLeavePage.rowAction("Annual leave", "Cancel").click();
    await hrMyLeavePage.confirmCancel.click();

    await expect(hrMyLeavePage.cancelDialog).toHaveCount(0);
    await expect(hrMyLeavePage.row("Annual leave")).toContainText("Cancelled");
    await expect(hrMyLeavePage.rowAction("Annual leave", "Cancel")).toHaveCount(0);
  });

  test("opens a request's approval timeline in a sheet", async ({
    mockApi,
    hrMyLeavePage,
    signedIn: _signedIn,
  }) => {
    const annual = buildStaffLeaveType();
    stubHrLeave(mockApi, {
      types: [annual],
      requests: [buildOwnStaffLeaveRequest(annual)],
    });
    await hrMyLeavePage.goto();

    await expect(hrMyLeavePage.row("Annual leave")).toContainText("Step 1 of 1: Imran Siddiqui");
    await hrMyLeavePage.rowAction("Annual leave", "Open").click();

    const sheet = hrMyLeavePage.timeline("Annual leave");
    await expect(sheet.getByText("Approval chain")).toBeVisible();
    await expect(sheet.getByText("Manager: Imran Siddiqui")).toBeVisible();
    await expect(sheet.getByText("Waiting for a decision")).toBeVisible();
  });
});

test.describe("phone-width layout", () => {
  test.use({ authUser: teacher, viewport: PHONE });

  test("fits a 390px screen: no sideways scroll, and the request form inside it", async ({
    mockApi,
    hrMyLeavePage,
    signedIn: _signedIn,
  }) => {
    const annual = buildStaffLeaveType();
    stubHrLeave(mockApi, { types: [annual], requests: [buildOwnStaffLeaveRequest(annual)] });
    await hrMyLeavePage.goto();

    await expect(hrMyLeavePage.balance("Annual leave")).toBeVisible();
    await expect(hrMyLeavePage.table).toBeVisible();
    // The table may scroll inside its own card; the page itself never scrolls sideways.
    const overflow = await hrMyLeavePage.sidewaysOverflow();
    expect(overflow).toBeLessThanOrEqual(0);
    const card = await hrMyLeavePage.balance("Annual leave").boundingBox();
    expect(card).not.toBeNull();
    expect((card?.x ?? 0) + (card?.width ?? 0)).toBeLessThanOrEqual(PHONE.width);

    await hrMyLeavePage.newRequest.click();
    await expect(hrMyLeavePage.dialog).toBeVisible();
    await expect(hrMyLeavePage.submit).toBeInViewport();
    const dialog = await hrMyLeavePage.dialog.boundingBox();
    expect(dialog?.width ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(PHONE.width);
  });
});
