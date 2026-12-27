import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { invitationLink } from "@/lib/live-mail";
import { LIVE_JOB_TIMEOUT_MS } from "@/lib/live-jobs";
import { totpCode, untilNextStep } from "@/lib/live-platform";
import { shot } from "@/lib/pilot-journey/capture";
import { PILOT_MODULES, pilotSchool } from "@/lib/pilot-journey/school";
import { E2E_PLATFORM_OPERATOR_EMAIL, E2E_PLATFORM_TOTP_KEY } from "@/lib/seed-constants";

/**
 * Live lane — requires the real stack, seeded (`seed_e2e_data`; see
 * `tests/live/tenant-isolation.spec.ts`'s header for the run command), with Mailpit.
 *
 * Phase 2's exit criterion 2 (audit §3 and §10, PR 25): a school nobody seeded goes from creation
 * to a parent reading results and fees. Only the platform operator exists beforehand. Everyone
 * else joins through the link in their own email and holds the default roles the owner gave them,
 * which is what a seeded spec cannot prove.
 *
 * One test, because every step needs the one before it. Each person signs in once, in a context of
 * their own, and moves by clicks (e2e/AGENTS.md).
 *
 * With `E2E_CAPTURE_GUIDE` it also saves the user guides' pictures (`shot`).
 */
/** Three uploads or runs plus the results job. */
const JOBS = 4;
/** The operator's code may already be spent, and the next one is up to 30 s away. */
const TOTP_WAIT_MS = 30_000;
/** Every screen in between, for seven people. */
const SCREENS_MS = 600_000;

test.use({ storageState: { cookies: [], origins: [] }, trace: "retain-on-failure" });
// A retry would hide the first failure behind a second school's.
test.describe.configure({ retries: 0 });

test("a new school goes from creation to a parent reading results and fees", async ({
  page,
  loginPage,
  platformConsolePage: platform,
  joinSchool,
}) => {
  test.setTimeout(JOBS * LIVE_JOB_TIMEOUT_MS + TOTP_WAIT_MS + SCREENS_MS);
  const school = pilotSchool();

  await test.step("the operator signs in with a password and a code", async () => {
    await loginPage.goto();
    await loginPage.signIn({
      identifier: E2E_PLATFORM_OPERATOR_EMAIL,
      password: env.LIVE_ADMIN_PASSWORD,
    });
    await expect(page).toHaveURL("/mfa/verify");
    const refused = page.getByRole("alert").filter({ hasText: /code isn't right/i });
    await platform.mfaCode.fill(totpCode(E2E_PLATFORM_TOTP_KEY));
    await platform.mfaSubmit.click();
    await expect(platform.newSchool.or(refused)).toBeVisible();
    if (await refused.isVisible()) {
      // A code works once per 30 s step, and another spec signs in as the same operator.
      await page.waitForTimeout(untilNextStep());
      await platform.mfaCode.fill(totpCode(E2E_PLATFORM_TOTP_KEY));
      await platform.mfaSubmit.click();
    }
    await expect(platform.newSchool).toBeVisible();
  });

  await test.step("the operator adds a plan with the school's modules", async () => {
    await platform.section("Plans").click();
    await platform.newPlan.click();
    await platform.field("Plan name").fill(school.plan.name);
    await platform.field("Code").fill(school.plan.code);
    await platform.field("Price per period").fill("5000");
    for (const module of PILOT_MODULES) {
      await platform.planModule(module).check();
    }
    await platform.dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(platform.row(school.plan.name)).toBeVisible();
  });

  await test.step("the operator creates the school and provisions it", async () => {
    await platform.section("Tenants").click();
    await platform.newSchool.click();
    await platform.field("School name").fill(school.name);
    await platform.field("Subdomain").fill(school.slug);
    await platform.field("Contact name").fill(school.owner.name);
    await platform.field("Contact email").fill(school.owner.email);
    await platform.field("Timezone").fill(school.timezone);
    await platform.field("Currency").fill(school.currency);
    await platform.dialog.getByRole("button", { name: "Create school" }).click();
    await platform.row(school.name).getByRole("link", { name: school.name }).click();
    await expect(platform.status).toHaveText("Provisioning");

    await platform.action("Provision").click();
    await platform.trialPlan.click();
    await platform.option(school.plan.name).click();
    await platform.dialog.getByRole("button", { name: "Provision school" }).click();
    await expect(platform.status).toHaveText("Trial");
  });

  await test.step("the owner accepts the emailed invitation and signs in", async () => {
    const owner = await joinSchool(school, school.owner, {
      onInvitation: (invited) => shot(invited, "owner-01-accept-invitation"),
      link: await invitationLink(school.owner.email),
    });
    await expect(owner.page).toHaveURL("/dashboard");
    await expect(owner.screens.setupWizard.card).toBeVisible();
    await shot(owner.page, "owner-02-home");
  });
});
