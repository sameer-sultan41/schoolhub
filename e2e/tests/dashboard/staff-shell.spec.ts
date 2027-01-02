import { SCHOOL_ADMIN_PERMISSIONS, buildUser } from "@/data/factories";
import { expect, test } from "@/fixtures";
import {
  AccountStore,
  DEFAULT_CREDENTIALS,
  MFA_APP_CODE,
  MFA_RECOVERY_CODES,
  PORTAL_IDS,
  buildNotification,
  changePasswordModule,
  notificationsModule,
  type MockApi,
} from "@/mocks";

/**
 * What every staff page's shell offers the signed-in person: their unread count and inbox, their
 * password, and a page for an address that leads nowhere. That the inbox holds only the caller's
 * own rows, and that a changed password works, is the Django suite's job.
 */

const NEW_PASSWORD = "a-better-password-2";

/** Two unread notifications for a staff member. */
function stubAccount(mockApi: MockApi): AccountStore {
  const store = new AccountStore([
    buildNotification({ title: "Leave request to approve", body: "Sana Khan asked for 2 days." }),
    buildNotification({ id: PORTAL_IDS.attendanceNotification, title: "Notice published" }),
  ]);
  mockApi.use(notificationsModule(store), changePasswordModule(store));
  return store;
}

test.describe("the staff shell", () => {
  test.use({
    authUser: buildUser({
      permissions: [...SCHOOL_ADMIN_PERMISSIONS, "platform.notification.view"],
    }),
  });

  test("the header and footer carry the product's own controls and nothing of the vendor's", async ({
    page,
    dashboardPage,
    staffAccountPage,
    signedIn: _signedIn,
  }) => {
    await dashboardPage.goto();

    await expect(staffAccountPage.bell("Notifications")).toBeVisible();
    await expect(staffAccountPage.headerButtons).toHaveCount(2);
    await expect(staffAccountPage.headerButtons.first()).toHaveAccessibleName("Preferences");
    await expect(staffAccountPage.headerButtons.last()).toHaveAccessibleName("Account");
    await expect(page.getByRole("contentinfo")).toContainText("SchoolHub");
    await expect(page.getByText(/keenthemes|metronic/i)).toHaveCount(0);
  });

  test("the phone header carries the platform's logo", async ({
    page,
    dashboardPage,
    staffAccountPage,
    signedIn: _signedIn,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await dashboardPage.goto();

    await expect(staffAccountPage.headerLogo).toBeVisible();
  });

  test("the bell shows the unread count, opens the inbox, and follows what is read", async ({
    page,
    mockApi,
    dashboardPage,
    staffAccountPage,
    signedIn: _signedIn,
  }) => {
    const store = stubAccount(mockApi);
    await dashboardPage.goto();

    await staffAccountPage.bell("Notifications, 2 unread").click();
    await expect(page).toHaveURL("/notifications");
    await expect(staffAccountPage.heading).toHaveText("Notifications");

    await staffAccountPage.notification("Leave request to approve").click();
    await expect(page.getByText("Sana Khan asked for 2 days.")).toBeVisible();
    await expect(staffAccountPage.bell("Notifications, 1 unread")).toBeVisible();
    expect(store.markedRead).toEqual([PORTAL_IDS.feesNotification]);

    await staffAccountPage.markAllRead.click();
    await expect(staffAccountPage.bell("Notifications")).toBeVisible();
  });

  test("a staff member changes their password from the user menu", async ({
    page,
    mockApi,
    dashboardPage,
    staffAccountPage,
    signedIn: _signedIn,
  }) => {
    const store = stubAccount(mockApi);
    await dashboardPage.goto();
    await dashboardPage.openUserMenu();
    await staffAccountPage.accountItem.click();

    await expect(page).toHaveURL("/account");
    await expect(staffAccountPage.heading).toHaveText("Account");

    await staffAccountPage.currentPassword.fill("not-the-password");
    await staffAccountPage.newPassword.fill(NEW_PASSWORD);
    await staffAccountPage.confirmPassword.fill(NEW_PASSWORD);
    await staffAccountPage.changePassword.click();
    await expect(page.getByText("Current password is incorrect.")).toBeVisible();

    await staffAccountPage.currentPassword.fill(store.password);
    await staffAccountPage.changePassword.click();
    await expect(page.getByText("Password changed.")).toBeVisible();
    expect(store.passwordChanges).toEqual([
      { current_password: store.password, new_password: NEW_PASSWORD },
    ]);
  });

  test("a staff member turns two-step sign-in on from their account page, then off", async ({
    page,
    dashboardPage,
    staffAccountPage: account,
    signedIn: _signedIn,
  }) => {
    await dashboardPage.goto();
    await dashboardPage.openUserMenu();
    await account.accountItem.click();

    await account.turnOnTwoStep.click();
    await account.twoStepPassword.fill(DEFAULT_CREDENTIALS.password);
    await account.startTwoStep.click();
    await account.twoStepCode.fill(MFA_APP_CODE);
    await account.confirmTwoStep.click();

    await expect(account.recoveryCodes).toHaveText([...MFA_RECOVERY_CODES]);
    await expect(account.finishTwoStep).toBeDisabled();
    await account.codesSaved.check();
    await account.finishTwoStep.click();
    await expect(account.turnOffTwoStep).toBeFocused();

    // The server's own answer, not only what the page remembered.
    await page.reload();
    await account.turnOffTwoStep.click();
    await account.twoStepPassword.fill(DEFAULT_CREDENTIALS.password);
    await account.twoStepCode.fill("000000");
    await account.turnOffSubmit.click();
    await expect(account.turnOffDialog.getByText("That code isn't right")).toBeVisible();

    await account.useRecoveryCode.click();
    await account.recoveryCode.fill(MFA_RECOVERY_CODES[0]);
    await account.turnOffSubmit.click();
    await expect(account.turnOffDialog).toBeHidden();
    await expect(account.turnOnTwoStep).toBeVisible();
  });

  test("an address with no page says so and leads home", async ({
    page,
    dashboardPage,
    signedIn: _signedIn,
  }) => {
    await dashboardPage.goto({ path: "/no-such-page" });

    await expect(dashboardPage.heading).toHaveText("Page not found");
    await page.getByRole("link", { name: "Go to your home page" }).click();
    await expect(page).toHaveURL("/dashboard");
  });

  test("a malformed record address keeps the shell around the not-found page", async ({
    dashboardPage,
    signedIn: _signedIn,
  }) => {
    await dashboardPage.goto({ path: "/fees/invoices/not-an-id" });

    await expect(dashboardPage.heading).toHaveText("Page not found");
    await expect(dashboardPage.nav).toBeVisible();
  });
});
