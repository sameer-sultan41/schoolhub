import { expect, test } from "@/fixtures";
import { buildRole, buildUser, uuid } from "@/data/factories";
import {
  buildDriver,
  buildMaintenance,
  buildReconciliationRow,
  buildRoute,
  buildVehicle,
  jobsModule,
  maintenanceModule,
  type MockApi,
  REPORT_EXPORT_GLOB,
  transportModule,
  TransportReportsState,
  TransportStore,
} from "@/mocks";

/**
 * Running transport day to day against a stubbed API: a job is completed and its cost sent once,
 * the billing report is run and exported, a month's riders are billed from it, and a driver reads
 * their riders and reports a delay on a phone. Whether the server agrees with the stubs is the
 * Django suite's job (`apps/transport/`).
 */

const manager = buildUser({
  id: uuid(),
  full_name: "Kamran Shah",
  permissions: [
    "transport.vehicle.view",
    "transport.maintenance.view",
    "transport.maintenance.create",
    "transport.maintenance.update",
    "transport.report.view",
    "transport.report.export",
  ],
  roles: [buildRole({ slug: "transport_manager", name: "Transport Manager", scope: "all" })],
});

test.describe("a transport manager", () => {
  test.use({ authUser: manager });

  test("completes a job once, though the button is clicked twice, and its cost goes to finance", async ({
    page,
    mockApi,
    transportMaintenancePage,
    signedIn: _signedIn,
  }) => {
    const vehicle = buildVehicle();
    const jobs = [buildMaintenance(vehicle, { status: "in_progress", down_from: "2026-12-20" })];
    mockApi.use(
      transportModule(new TransportStore({ vehicles: [vehicle] })),
      maintenanceModule(jobs),
    );

    await transportMaintenancePage.goto();
    await transportMaintenancePage.button("Complete LEB-1234's maintenance").click();
    const dialog = transportMaintenancePage.dialog("Complete LEB-1234's maintenance");
    await dialog.getByLabel("Cost", { exact: true }).fill("4500");
    await dialog.getByLabel("Tax", { exact: true }).fill("0");
    await transportMaintenancePage.pick("Paid by", "Cash", dialog);
    await dialog.getByRole("button", { name: "Complete work" }).dblclick();

    await expect(
      page.getByText(
        "LEB-1234's maintenance is completed. Its cost is waiting for finance to approve it.",
      ),
    ).toBeVisible();
    await expect(transportMaintenancePage.row("Oil change")).toContainText("Completed");
    expect(jobs[0]).toMatchObject({ cost: "4500", payment_method: "cash", status: "completed" });
    expect(mockApi.countCalls("POST", "/vehicle-maintenance/:jobAction")).toBe(1);
  });

  test("runs the billing report and downloads its export", async ({
    page,
    mockApi,
    transportReportsPage,
    signedIn: _signedIn,
  }) => {
    const reports = new TransportReportsState({ rows: [buildReconciliationRow()] });
    mockApi.use(reports.module(), jobsModule(reports.jobsOptions()));
    await page.route(REPORT_EXPORT_GLOB, (route) =>
      route.fulfill({
        status: 200,
        headers: { "content-disposition": 'attachment; filename="billing.xlsx"' },
        body: "PK",
      }),
    );

    await transportReportsPage.goto({ path: "/transport/reports/fleet-register" });
    await transportReportsPage.kindTab("Billing reconciliation").click();
    await expect(page).toHaveURL(/\/billing-reconciliation/);
    await transportReportsPage.button("Run report").click();
    const table = transportReportsPage.table("Billing reconciliation");
    await expect(table).toContainText("Needs Bill now");
    await expect(table).toContainText("1,000.00");

    const download = page.waitForEvent("download");
    await transportReportsPage.button("Export XLSX").click();

    expect((await download).url()).toBe(reports.downloadUrl);
  });

  test("shows a fixed message when an export fails, never the server's own text", async ({
    page,
    mockApi,
    transportReportsPage,
    signedIn: _signedIn,
  }) => {
    const reports = new TransportReportsState({
      rows: [buildReconciliationRow()],
      exportError: "KeyError: 'route_id'",
    });
    mockApi.use(reports.module(), jobsModule(reports.jobsOptions()));

    await transportReportsPage.goto({ path: "/transport/reports/billing-reconciliation" });
    await transportReportsPage.button("Run report").click();
    await transportReportsPage.button("Export CSV").click();

    await expect(page.getByText(/^The export of Billing reconciliation.* failed\.$/)).toBeVisible();
    await expect(page.getByText(/KeyError/)).toHaveCount(0);
  });
});

test.describe("someone who reads transport reports and issues invoices", () => {
  test.use({
    authUser: buildUser({
      id: uuid(),
      full_name: "Sana Iqbal",
      permissions: ["transport.report.view", "fees.invoice.create"],
      roles: [buildRole({ slug: "accountant", name: "Accountant", scope: "all" })],
    }),
  });

  test("bills a month's riders in bulk, seeing first whom it leaves out", async ({
    mockApi,
    transportReportsPage,
    signedIn: _signedIn,
  }) => {
    const reports = new TransportReportsState({
      rows: [buildReconciliationRow()],
      toBill: { riders: 2, no_fee_structure: 0, no_price: 1 },
    });
    mockApi.use(reports.module(), jobsModule(reports.jobsOptions()));

    await transportReportsPage.goto({
      path: "/transport/reports/billing-reconciliation?from=2026-09-01&to=2026-09-30",
    });
    await transportReportsPage.button("Bill a month now").click();
    const dialog = transportReportsPage.dialog("Bill a month's riders now");
    await expect(dialog.getByText("2 students will be billed for September 2026.")).toBeVisible();
    await expect(dialog.getByText(/^1 other student is not billed here/)).toBeVisible();
    expect(reports.billRequests).toEqual([]);
    const reportRuns = reports.runs.length;

    await dialog.getByRole("button", { name: "Issue 2 invoices" }).click();

    await expect(dialog.getByText("2 invoices were issued.")).toBeVisible();
    expect(reports.billRequests).toEqual([{ month: "2026-09-01" }]);
    await expect.poll(() => reports.runs.length).toBeGreaterThan(reportRuns);
  });
});

test.describe("a driver on a phone", () => {
  /** The narrowest phone the dashboard supports. */
  const PHONE = { width: 360, height: 740 };
  test.use({
    viewport: PHONE,
    authUser: buildUser({
      id: uuid(),
      full_name: "Aslam Khan",
      permissions: ["transport.route.view", "transport.trip-alert.create"],
      roles: [buildRole({ slug: "transport_staff", name: "Transport Staff", scope: "own" })],
    }),
  });

  /** "Gulberg", a morning route driven by the signed-in user, and a route of someone else's. */
  function stubCrew(mockApi: MockApi, { drives }: { drives: boolean }) {
    const self = buildDriver();
    const route = buildRoute({
      shift: "morning",
      driver_id: drives ? self.id : null,
      uncovered_reasons: [],
    });
    const rider = {
      student_name: "Ayesha Khan",
      class_name: "Grade 1",
      section_name: "A",
      stop_name: "Main Market",
      time: "07:30:00",
      emergency_phone: "+92 300 1112223",
    };
    mockApi.use(
      transportModule(
        new TransportStore({
          routes: [route, buildRoute({ name: "Johar Town" })],
          drivers: [self],
          crewStaffId: self.staff_id,
          manifests: { [route.id]: [rider, { ...rider, student_name: "Bilal Aziz" }] },
        }),
      ),
    );
  }

  test("lands on their riders, reports a delay once and saves the list", async ({
    page,
    mockApi,
    transportMyRoutePage,
    signedIn: _signedIn,
  }) => {
    stubCrew(mockApi, { drives: true });

    await transportMyRoutePage.goto();
    await expect(page).toHaveURL(/\/transport\/my-route$/);
    await expect(transportMyRoutePage.route("Gulberg")).toBeVisible();
    await expect(transportMyRoutePage.route("Johar Town")).toHaveCount(0);
    await expect(transportMyRoutePage.riders).toHaveCount(2);
    await expect(transportMyRoutePage.riders.first()).toContainText("07:30, Main Market");
    await expect(
      page.getByRole("link", { name: /Call the emergency contact of Ayesha Khan/ }),
    ).toHaveAttribute("href", "tel:+92 300 1112223");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    const download = page.waitForEvent("download");
    await transportMyRoutePage.button("Riders PDF: Morning").click();
    expect((await download).suggestedFilename()).toBe("Gulberg-morning.pdf");

    await transportMyRoutePage.button("Report delay").click();
    const dialog = transportMyRoutePage.dialog("Report a delay on Gulberg");
    await dialog.getByLabel("Minutes late").fill("20");
    await transportMyRoutePage.pick("Reason", "Traffic", dialog);
    const submit = dialog.getByRole("button", { name: "Tell families" });
    await expect(submit).toBeInViewport();
    await submit.dblclick();

    await expect(page.getByText("The families of 2 riders are being told.")).toBeVisible();
    expect(mockApi.countCalls("POST", "/routes/:action")).toBe(1);
  });

  test("is told when they have no route", async ({
    page,
    mockApi,
    transportMyRoutePage,
    signedIn: _signedIn,
  }) => {
    stubCrew(mockApi, { drives: false });

    await transportMyRoutePage.goto();

    await expect(page.getByText("You have no route")).toBeVisible();
    await expect(page.getByText("Ayesha Khan")).toHaveCount(0);
  });
});
