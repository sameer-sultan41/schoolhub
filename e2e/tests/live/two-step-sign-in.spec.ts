import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { keyFromBase32, nextTotpCode, totpCode } from "@/lib/live-platform";
import { clearSeededOwnerTwoStep } from "@/lib/live-two-step";
import { E2E_MFA_OWNER_EMAIL } from "@/lib/seed-constants";

/**
 * Live lane — requires the real stack, seeded (see `tests/live/tenant-isolation.spec.ts`'s
 * header for the run command).
 *
 * A school's owner turns two-step sign-in on (ADR-0085), signs in with it and turns it off with a
 * recovery code. Only the real server can show that a code computed from the key on screen is
 * accepted, that the next sign-in asks for one, and that a saved recovery code works. The owner
 * is seeded for this spec alone: no other login may start asking for a code.
 *
 * Two real sign-ins, and the enrol, confirm, verify and disable calls count against the auth
 * throttle too (e2e/AGENTS.md).
 */
test.use({ storageState: { cookies: [], origins: [] } });

test("an owner turns two-step sign-in on, signs in with it and turns it off", async ({
  page,
  liveApiClient,
  loginPage,
  dashboardPage,
  platformConsolePage: consolePage,
  staffAccountPage: account,
}) => {
  test.setTimeout(60_000);
  const credentials = { identifier: E2E_MFA_OWNER_EMAIL, password: env.LIVE_ADMIN_PASSWORD };
  let key: Buffer = Buffer.alloc(0);
  let recoveryCode = "";

  await test.step("clear what a failed attempt left, then sign in with only the password", async () => {
    await clearSeededOwnerTwoStep(liveApiClient);
    await loginPage.goto();
    await loginPage.signIn(credentials);
    await expect(page).toHaveURL("/dashboard");
  });

  await test.step("turn it on from the account page", async () => {
    await dashboardPage.openUserMenu();
    await account.accountItem.click();
    await account.turnOnTwoStep.click();
    await account.twoStepPassword.fill(credentials.password);
    await account.startTwoStep.click();

    key = keyFromBase32(await account.twoStepKey.innerText());
    await account.twoStepCode.fill(totpCode(key));
    await account.confirmTwoStep.click();

    await expect(account.recoveryCodes).toHaveCount(10);
    recoveryCode = await account.recoveryCodes.first().innerText();
    await account.codesSaved.check();
    await account.finishTwoStep.click();
    await expect(account.turnOffTwoStep).toBeVisible();
  });

  await test.step("the next sign-in asks for a code", async () => {
    const signOut = await dashboardPage.openUserMenu();
    await signOut.click();
    await expect(page).toHaveURL("/login");
    await loginPage.signIn(credentials);

    await consolePage.mfaCode.fill(nextTotpCode(key));
    await consolePage.mfaSubmit.click();
    await expect(page).toHaveURL("/dashboard");
  });

  await test.step("turn it off with a recovery code", async () => {
    await dashboardPage.openUserMenu();
    await account.accountItem.click();
    await account.turnOffTwoStep.click();
    await account.twoStepPassword.fill(credentials.password);
    await account.useRecoveryCode.click();
    await account.recoveryCode.fill(recoveryCode);
    await account.turnOffSubmit.click();
    await expect(account.turnOnTwoStep).toBeVisible();
  });
});
