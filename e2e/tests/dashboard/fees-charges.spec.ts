import { expect, test } from "@/fixtures";
import { buildRole, buildUser, uuid } from "@/data/factories";
import { buildStudentCharge, studentChargesModule } from "@/mocks";

/**
 * The student charges screen against a stubbed API: one student is billed now and another's charge
 * is waived. Whether the server agrees with the stub is the Django suite's job
 * (`apps/fees_finance/`).
 */

test.use({
  authUser: buildUser({
    id: uuid(),
    full_name: "Nadia Iqbal",
    permissions: ["fees.charge.view", "fees.charge.waive", "fees.invoice.create"],
    roles: [buildRole({ slug: "accountant", name: "Accountant", scope: "all" })],
  }),
});

test("bills a student now, once, and waives another's charge with a reason", async ({
  page,
  mockApi,
  feeChargesPage,
  signedIn: _signedIn,
}) => {
  const student = uuid();
  const charges = [
    buildStudentCharge({ student, description: "Transport: Gulberg" }),
    buildStudentCharge({
      student,
      description: "Transport: Liberty",
      status: "covered",
      amount: "0.00",
    }),
    buildStudentCharge({ student_name: "Bilal Aziz", description: "Transport: Johar Town" }),
  ];
  mockApi.use(studentChargesModule(charges));

  await feeChargesPage.goto();
  await expect(feeChargesPage.row("Transport: Gulberg")).toContainText("3,500.00");
  await expect(feeChargesPage.row("Transport: Liberty")).toHaveCount(0);

  await feeChargesPage.button("Bill Ayesha Khan now").click();
  await feeChargesPage
    .dialog("Bill Ayesha Khan now")
    .getByRole("button", { name: "Issue invoice" })
    .dblclick();
  await expect(page.getByText("Invoice INV-E2E-0042 issued.")).toBeVisible();
  await expect(feeChargesPage.row("Transport: Gulberg")).toHaveCount(0);
  expect(mockApi.countCalls("POST", "/students/:studentAction")).toBe(1);

  await feeChargesPage.button("Waive Transport: Johar Town for Bilal Aziz").click();
  const waive = feeChargesPage.dialog("Waive a charge for Bilal Aziz");
  await waive.getByLabel("Reason").fill("The bus was off the road");
  await waive.getByRole("button", { name: "Waive charge" }).click();
  await expect(page.getByText("No pending charges")).toBeVisible();

  await feeChargesPage.filterByStatus("All statuses");
  await expect(feeChargesPage.row("Transport: Johar Town")).toContainText(
    "The bus was off the road",
  );
  const covered = feeChargesPage.row("Transport: Liberty");
  await expect(covered).toContainText("Another charge already pays for this month.");
  await expect(covered.getByRole("button")).toHaveCount(0);
});

test("leaves an earlier month never invoiced for its own Bill now", async ({
  page,
  mockApi,
  feeChargesPage,
  signedIn: _signedIn,
}) => {
  const student = uuid();
  mockApi.use(
    studentChargesModule([
      buildStudentCharge({ student, description: "Transport: Gulberg, October 2026" }),
      buildStudentCharge({
        student,
        description: "Transport: Gulberg, September 2026",
        period_start: "2026-09-01",
        period_end: "2026-09-30",
      }),
    ]),
  );

  await feeChargesPage.goto();
  const october = feeChargesPage.row("Transport: Gulberg, October 2026");
  await october.getByRole("button", { name: "Bill Ayesha Khan now" }).click();
  await feeChargesPage
    .dialog("Bill Ayesha Khan now")
    .getByRole("button", { name: "Issue invoice" })
    .click();

  await expect(page.getByText("Invoice INV-E2E-0042 issued.")).toBeVisible();
  await expect(october).toHaveCount(0);
  await expect(feeChargesPage.row("Transport: Gulberg, September 2026")).toBeVisible();
});
