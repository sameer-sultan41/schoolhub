import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { accountantSession } from "@/lib/live-fees";
import {
  activeStructure,
  enrolledStudentScope,
  generate,
  type LiveInvoice,
  SETUP_MARGIN_MS,
} from "@/lib/live-fees-scope";
import { linkSeededGuardian } from "@/lib/live-guardian";
import { awaitJobResult, LIVE_JOB_TIMEOUT_MS } from "@/lib/live-jobs";
import { baselineSession } from "@/lib/live-sessions";
import {
  E2E_BASELINE_SESSION_NAME,
  E2E_DRIVER_NAME,
  E2E_GUARDIAN_EMAIL,
  E2E_TRANSPORT_FEE,
  E2E_TRANSPORT_MANAGER_EMAIL,
  E2E_TRANSPORT_ROUTE,
  E2E_TRANSPORT_STOP,
  E2E_TRANSPORT_VEHICLE,
} from "@/lib/seed-constants";

/**
 * Live lane — requires the real stack, seeded (`seed_e2e_data`; see
 * `tests/live/tenant-isolation.spec.ts`'s header for the run command).
 *
 * transport.md §7 from the office to the family: the seeded transport manager puts a student on a
 * route, the month's invoice run bills the ride, and the guardian finds the transport line on the
 * invoice and the ride on the child's Transport page. What only the browser on a real stack
 * proves: that the form's body is one the server accepts under the manager's real keys, that the
 * ride it stores is the one the invoice run prices, and that the family reads both back.
 *
 * The student is enrolled in the seeded baseline session, because the portal shows only rides that
 * are not over; campus, class and section are run-unique, so the run bills this student alone. It
 * bills next month: the ride starts today, so next month is ridden in full and costs the stop's
 * whole price whatever the day.
 *
 * Auth budget (`AuthEndpointThrottle`, e2e/AGENTS.md): **two** browser logins (the manager and the
 * guardian, one context each) and **no** refresh: every later screen is reached by a click. The
 * accountant and the owner are the worker's cached API sessions.
 *
 * Waits: one invoice job, awaited over the API before the guardian signs in, so the test's budget
 * is that plus the setup margin. Nothing in the browser polls.
 */
test.use({ storageState: { cookies: [], origins: [] } });

/** The first of next month, and its name as an invoice line writes it. */
function nextMonth(): { start: string; label: string } {
  const now = new Date();
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return {
    start: first.toISOString().slice(0, 10),
    label: first.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
  };
}

test.describe("transport billing (real API, manager and guardian)", () => {
  test("a student is put on a route, billed for it, and the family sees both", async ({
    page,
    loginPage,
    dashboardPage,
    transportRidersPage,
    signInAsSecondIdentity,
    liveApiClient,
  }) => {
    test.setTimeout(LIVE_JOB_TIMEOUT_MS + SETUP_MARGIN_MS);
    const month = nextMonth();
    const monthlyFee = Number(E2E_TRANSPORT_FEE).toLocaleString("en-US", {
      minimumFractionDigits: 2,
    });
    const scope = await enrolledStudentScope(liveApiClient, await baselineSession(liveApiClient));
    await linkSeededGuardian(liveApiClient, scope.studentId);

    await test.step("the manager assigns the student to a route", async () => {
      await loginPage.goto();
      await loginPage.signIn({
        identifier: E2E_TRANSPORT_MANAGER_EMAIL,
        password: env.LIVE_ADMIN_PASSWORD,
      });
      await expect(page).toHaveURL("/dashboard");
      // The permission-gated nav renders only after the dashboard's own data loads.
      await expect(dashboardPage.heading).toBeVisible();
      await dashboardPage.navGroup("Transport").click();
      await dashboardPage.navLink("Riders").click();
      await expect(page).toHaveURL(/\/transport\/assignments/);

      await transportRidersPage.button("Assign student").click();
      const dialog = transportRidersPage.dialog("Assign student");
      await transportRidersPage.pickStudent(scope.studentName, scope.studentName);
      await transportRidersPage.pick("Academic session", E2E_BASELINE_SESSION_NAME, dialog);
      // The label ends with the seats left, which other specs' riders change.
      await transportRidersPage.pick("Route", new RegExp(`^${E2E_TRANSPORT_ROUTE} \\(`), dialog);
      await transportRidersPage.pick("Pickup stop", E2E_TRANSPORT_STOP, dialog);
      await dialog.getByRole("button", { name: "Assign", exact: true }).click();
      await expect(
        page.getByText(`${scope.studentName} is assigned to ${E2E_TRANSPORT_ROUTE}.`),
      ).toBeVisible();
    });

    const invoice = await test.step("next month's invoice run bills the ride", async () => {
      const accountant = await accountantSession();
      const jobId = await generate(accountant, {
        fee_structure: await activeStructure(accountant, scope),
        period_start: month.start,
      });
      const result = await awaitJobResult<{ issued: number; skipped: number }>(accountant, jobId);
      expect(result).toMatchObject({ issued: 1, skipped: 0 });
      const listed = await accountant.get<LiveInvoice[]>("/fee-invoices", {
        query: { student: scope.studentId },
      });
      const [issued] = listed.data as [LiveInvoice];
      return issued;
    });

    await test.step("the guardian finds the line and the ride", async () => {
      const guardian = await signInAsSecondIdentity({
        identifier: E2E_GUARDIAN_EMAIL,
        password: env.LIVE_ADMIN_PASSWORD,
      });
      await expect(guardian.page).toHaveURL(/\/portal$/);
      // By card, not the switcher: there is a switcher only once other specs link more children.
      await guardian.portalPage.openChild(scope.studentName);
      await expect(guardian.page).toHaveURL(new RegExp(`/portal/${scope.studentId}$`));

      await guardian.portalPage.tab("Fees").click();
      await guardian.portalChildPage.invoice(invoice.invoice_no).click();
      await expect(
        guardian.portalChildPage.invoiceLine(`Transport: ${E2E_TRANSPORT_ROUTE}, ${month.label}`),
      ).toContainText(monthlyFee);

      await guardian.portalPage.tab("Transport").click();
      const ride = guardian.portalChildPage.ride(E2E_TRANSPORT_ROUTE);
      await expect(ride).toContainText("Riding");
      await expect(ride).toContainText(`${E2E_TRANSPORT_STOP}, 07:10`);
      await expect(ride).toContainText(E2E_TRANSPORT_VEHICLE);
      await expect(ride).toContainText(E2E_DRIVER_NAME);
      await expect(ride).toContainText(monthlyFee);
    });
  });
});
