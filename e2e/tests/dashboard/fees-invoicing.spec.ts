import { expect, test } from "@/fixtures";
import {
  buildRole,
  buildUser,
  FEES_GRANTS_PERMISSIONS,
  FEES_INVOICING_PERMISSIONS,
  ORG_IDS,
  uuid,
} from "@/data/factories";
import { isApiCall } from "@/lib/request-matchers";
import {
  buildAcademicSession,
  buildFeeDiscount,
  buildFeeFine,
  buildFeeHead,
  buildFeeInvoice,
  buildFeeScholarship,
  buildStudent,
  buildFeeSchedule,
  buildFeeStructure,
  buildLedgerAccount,
  buildSchoolClass,
  feesGrantsModule,
  feesInvoicingModule,
  feesSetupModule,
  type FeeDiscount,
  type FeeFine,
  type FeeInvoice,
  type FeeScholarship,
  type FeesInvoicingOptions,
  jobsModule,
  type MockApi,
  schoolOrganizationModule,
  studentsModule,
} from "@/mocks";

/**
 * Fee invoicing (PR B) against a stubbed API: `/fees/invoices` (the list with its Defaulters
 * switch), the Generate invoices dialog (a 202 job and its created and skipped counts), an
 * invoice's page and Cancel. The stub (`feesInvoicingModule`) enforces the server's rules the
 * screens surface (L5): `:generate` skips whoever is already billed for the period, `:cancel`
 * is refused once money is paid, and `outstanding` means a balance owing on an invoice not
 * canceled. Whether the server really does is the live lane's
 * (`tests/live/api/fees-invoicing.spec.ts`).
 *
 * Grants (PR B2): `/fees/grants`, its Discounts, Scholarships and Fines sub-tabs. The stub
 * (`feesGrantsModule`) enforces the scholarship transition table, the notes an ending needs and
 * the fine that only a pending one can be waived.
 */

const session = buildAcademicSession({ id: ORG_IDS.currentSession, name: "2026-27" });
const grade1 = buildSchoolClass({ id: ORG_IDS.grade1, name: "Grade 1" });
const income = buildLedgerAccount({ code: "4001", name: "Tuition income" });
const head = buildFeeHead({ code: "TUI", name: "Tuition fee", ledger_account: income.id });
const structure = buildFeeStructure({
  name: "Grade 1 fees 2026",
  academic_session: session.id,
  school_class: grade1.id,
  status: "active",
  schedules: [buildFeeSchedule({ fee_head: head.id, amount: "1500.00" })],
});
const ayesha = { id: uuid(), name: "Ayesha Khan" };
const bilal = { id: uuid(), name: "Bilal Ahmed" };

// The seeded `accountant`'s keys for these screens, no wider (L55).
const accountant = buildUser({
  roles: [buildRole({ slug: "accountant", name: "Accountant" })],
  permissions: FEES_INVOICING_PERMISSIONS,
});
// `finance_staff` raises and generates invoices but cannot cancel one (`fees.invoice.update`).
const financeStaff = buildUser({
  roles: [buildRole({ slug: "finance_staff", name: "Finance staff" })],
  permissions: FEES_INVOICING_PERMISSIONS.filter((key) => key !== "fees.invoice.update"),
});

const GENERATE_PATH = /\/fee-invoices:generate$/;
const CANCEL_PATH = /\/fee-invoices\/[^/]+:cancel$/;

function stubInvoicingApi(mockApi: MockApi, invoices: FeeInvoice[] = []) {
  const jobs: NonNullable<FeesInvoicingOptions["jobs"]> = {};
  mockApi.use(
    schoolOrganizationModule({ academicSessions: [session], classes: [grade1] }),
    feesSetupModule({ accounts: [income], heads: [head], structures: [structure] }),
    feesInvoicingModule({
      invoices,
      structures: [structure],
      students: [ayesha, bilal],
      jobs,
    }),
    jobsModule({ jobs }),
  );
  return invoices;
}

function unpaid(overrides: Partial<FeeInvoice> = {}): FeeInvoice {
  return buildFeeInvoice({
    student: ayesha.id,
    student_name: ayesha.name,
    academic_session: session.id,
    fee_structure: structure.id,
    period_label: "2026-09",
    subtotal: "1500.00",
    balance_due: "1500.00",
    // The page draws its lines table only when the invoice has lines (an empty one says so instead).
    lines: [
      {
        id: uuid(),
        fee_head: head.id,
        fee_head_code: head.code,
        description: "Tuition fee",
        amount: "1500.00",
        discount_amount: "0.00",
        net_amount: 1500,
        source_type: "schedule",
        source_id: null,
      },
    ],
    ...overrides,
  });
}

test.describe("the accountant", () => {
  test.use({ authUser: accountant });

  test("generates a month's invoices, re-runs to skip them, then opens one and cancels it", async ({
    page,
    mockApi,
    feeInvoicesPage,
    signedIn: _signedIn,
  }) => {
    stubInvoicingApi(mockApi);
    await feeInvoicesPage.goto();
    await expect(feeInvoicesPage.table).toBeVisible();

    // The first run bills both students; the counts are the job's own.
    await feeInvoicesPage.generateButton.click();
    await feeInvoicesPage.structureSelect.click();
    await feeInvoicesPage.option("Grade 1 fees 2026").click();
    await feeInvoicesPage.monthInput.fill("2026-10");
    const firstRun = page.waitForRequest((r) => isApiCall(r, "POST", GENERATE_PATH));
    await feeInvoicesPage.submitGenerate.click();
    const request = await firstRun;
    expect(request.headers()["idempotency-key"]).toBeTruthy();
    expect(request.postDataJSON()).toEqual({
      fee_structure: structure.id,
      period_start: "2026-10-01",
    });
    await expect(feeInvoicesPage.generateDialog.getByText("2 invoices created")).toBeVisible();
    await expect(feeInvoicesPage.generateDialog.getByText(/0 students skipped/)).toBeVisible();

    // The list reloaded behind the dialog: one row per student, the structure's amount.
    await feeInvoicesPage.closeGenerateButton.click();
    await expect(feeInvoicesPage.row(ayesha.name)).toContainText("1,500.00");
    await expect(feeInvoicesPage.row(bilal.name)).toContainText("Grade 1 fees 2026");

    // The same month again bills nobody: a success that says so, not an error.
    await feeInvoicesPage.generateButton.click();
    await feeInvoicesPage.structureSelect.click();
    await feeInvoicesPage.option("Grade 1 fees 2026").click();
    await feeInvoicesPage.monthInput.fill("2026-10");
    await feeInvoicesPage.submitGenerate.click();
    await expect(
      feeInvoicesPage.generateDialog.getByText(
        "Nothing new to bill: everyone was already billed for this period.",
      ),
    ).toBeVisible();
    await expect(feeInvoicesPage.generateDialog.getByText(/2 students skipped/)).toBeVisible();
    await feeInvoicesPage.closeGenerateButton.click();
    await expect(feeInvoicesPage.table.getByRole("row")).toHaveCount(3);

    // Open Ayesha's invoice: its lines and the server's totals.
    await feeInvoicesPage.row(ayesha.name).getByRole("link").click();
    await expect(page).toHaveURL(/\/fees\/invoices\/[0-9a-f-]{36}$/);
    await expect(feeInvoicesPage.linesTable.getByText("Tuition fee")).toBeVisible();
    await expect(feeInvoicesPage.totalRow("Balance due")).toContainText("1,500.00");

    // Cancel needs a reason; the invoice reloads as canceled and offers no second Cancel.
    await feeInvoicesPage.cancelButton.click();
    const dialog = feeInvoicesPage.dialog(/^Cancel invoice INV-E2E-/);
    await dialog.getByRole("button", { name: "Cancel invoice", exact: true }).click();
    await expect(dialog.getByText("This field is required.")).toBeVisible();
    await dialog.getByLabel("Reason").fill("Raised in error");
    const cancel = page.waitForRequest((r) => isApiCall(r, "POST", CANCEL_PATH));
    await dialog.getByRole("button", { name: "Cancel invoice", exact: true }).click();
    expect((await cancel).postDataJSON()).toEqual({ reason: "Raised in error" });
    await expect(page.getByText("Canceled: Raised in error")).toBeVisible();
    await expect(feeInvoicesPage.cancelButton).toHaveCount(0);
  });

  test("bills one student for a trip, once, and is refused the same title again", async ({
    page,
    mockApi,
    feeInvoicesPage,
    signedIn: _signedIn,
  }) => {
    const invoices = stubInvoicingApi(mockApi);
    mockApi.use(
      studentsModule({
        students: [buildStudent({ id: ayesha.id, first_name: "Ayesha", last_name: "Khan" })],
      }),
    );
    await feeInvoicesPage.goto();

    const dialog = feeInvoicesPage.newInvoiceDialog;
    const issue = dialog.getByRole("button", { name: "Issue invoice", exact: true });
    await feeInvoicesPage.newInvoiceButton.click();
    await feeInvoicesPage.pickStudent("Ayesha", "Ayesha Khan");
    await dialog.getByLabel("What it is for", { exact: true }).fill("Museum trip");
    await dialog.getByLabel("Due date", { exact: true }).fill("2026-11-10");
    await feeInvoicesPage.fillLine(1, "TUI Tuition fee", "Museum entry", "500.00");
    await dialog.getByRole("button", { name: "Add line", exact: true }).click();
    await feeInvoicesPage.fillLine(2, "TUI Tuition fee", "Bus", "250.50");
    await expect(dialog.getByText("Total 750.50")).toBeVisible();
    await issue.dblclick();

    await expect(page.getByText("Invoice INV-E2E-0001 issued.")).toBeVisible();
    await expect(feeInvoicesPage.row("INV-E2E-0001")).toContainText("750.50");
    expect(invoices).toHaveLength(1);

    await feeInvoicesPage.newInvoiceButton.click();
    await feeInvoicesPage.pickStudent("Ayesha", "Ayesha Khan");
    await dialog.getByLabel("What it is for", { exact: true }).fill("Museum trip");
    await dialog.getByLabel("Due date", { exact: true }).fill("2026-11-10");
    await feeInvoicesPage.fillLine(1, "TUI Tuition fee", "Museum entry", "500.00");
    await issue.click();
    await expect(
      dialog.getByText("This student already has an invoice with this title. Use another title."),
    ).toBeVisible();
    expect(invoices).toHaveLength(1);
  });

  test("lists only the invoices still owing money under Defaulters", async ({
    page,
    mockApi,
    feeInvoicesPage,
    signedIn: _signedIn,
  }) => {
    stubInvoicingApi(mockApi, [
      unpaid({ invoice_no: "INV-E2E-0001" }),
      unpaid({
        invoice_no: "INV-E2E-0002",
        student: bilal.id,
        student_name: bilal.name,
        status: "paid",
        paid_total: "1500.00",
        balance_due: "0.00",
      }),
    ]);
    await feeInvoicesPage.goto();
    await expect(feeInvoicesPage.row("INV-E2E-0002")).toBeVisible();

    await feeInvoicesPage.defaultersSwitch.click();

    await expect(page).toHaveURL(/outstanding=true/);
    await expect(feeInvoicesPage.row("INV-E2E-0001")).toBeVisible();
    await expect(feeInvoicesPage.row("INV-E2E-0002")).toHaveCount(0);
  });

  test("is refused cancelling an invoice that was paid after the page loaded", async ({
    mockApi,
    feeInvoicesPage,
    signedIn: _signedIn,
  }) => {
    const [invoice] = stubInvoicingApi(mockApi, [unpaid()]);
    if (!invoice) throw new Error("the seeded invoice is missing");
    await feeInvoicesPage.gotoInvoice(invoice.id);
    await expect(feeInvoicesPage.cancelButton).toBeVisible();

    // A payment lands elsewhere while the page is open: the server refuses, the dialog says why.
    invoice.paid_total = "500.00";
    await feeInvoicesPage.cancelButton.click();
    const dialog = feeInvoicesPage.dialog(/^Cancel invoice INV-E2E-/);
    await dialog.getByLabel("Reason").fill("Raised in error");
    await dialog.getByRole("button", { name: "Cancel invoice", exact: true }).click();
    await expect(
      dialog.getByText(
        "500.00 has been paid against this invoice. Refund the payment rather than cancelling the charge.",
      ),
    ).toBeVisible();
    await expect(dialog).toBeVisible();
  });
});

test.describe("finance staff", () => {
  test.use({ authUser: financeStaff });

  test("generate invoices but are offered no Cancel", async ({
    mockApi,
    feeInvoicesPage,
    signedIn: _signedIn,
  }) => {
    const [invoice] = stubInvoicingApi(mockApi, [unpaid()]);
    if (!invoice) throw new Error("the seeded invoice is missing");
    await feeInvoicesPage.goto();
    await expect(feeInvoicesPage.generateButton).toBeVisible();

    await feeInvoicesPage.gotoInvoice(invoice.id);
    await expect(feeInvoicesPage.linesTable).toBeVisible();
    await expect(feeInvoicesPage.cancelButton).toHaveCount(0);
  });
});

// --- grants: discounts, scholarships and fines

const REVOKE_BUTTON = /^Revoke /;
const DISCOUNT_APPROVE_PATH = /\/discounts\/[^/]+:approve$/;
const REVOKE_PATH = /\/discounts\/[^/]+:revoke$/;
const WAIVE_PATH = /\/fines\/[^/]+:waive$/;
const SCHOLARSHIP_PATH = /\/scholarships\/[^/]+$/;

const fineHead = buildFeeHead({
  code: "FIN",
  name: "Fines",
  category: "fine",
  ledger_account: income.id,
});
const student = buildStudent({ id: ayesha.id, first_name: "Ayesha", last_name: "Khan" });
// The seeded `accountant`'s grants keys, with the reads the create forms' pickers make (L55).
const grantsAccountant = buildUser({
  roles: [buildRole({ slug: "accountant", name: "Accountant" })],
  permissions: FEES_GRANTS_PERMISSIONS,
});

function stubGrantsApi(
  mockApi: MockApi,
  seed: {
    discounts?: FeeDiscount[];
    scholarships?: FeeScholarship[];
    fines?: FeeFine[];
  } = {},
) {
  const discounts = seed.discounts ?? [];
  const scholarships = seed.scholarships ?? [];
  const fines = seed.fines ?? [];
  mockApi.use(
    schoolOrganizationModule({ academicSessions: [session], classes: [grade1] }),
    feesSetupModule({ accounts: [income], heads: [head, fineHead], structures: [structure] }),
    studentsModule({ students: [student] }),
    feesGrantsModule({
      discounts,
      scholarships,
      fines,
      students: [ayesha],
      userId: grantsAccountant.id,
    }),
  );
  return { discounts, scholarships, fines };
}

test.describe("the accountant on Grants", () => {
  test.use({ authUser: grantsAccountant });

  test("adds a discount that waits for someone else to approve it", async ({
    mockApi,
    feeGrantsPage,
    signedIn: _signedIn,
  }) => {
    const { discounts } = stubGrantsApi(mockApi);
    await feeGrantsPage.goto();
    await expect(feeGrantsPage.table("Discounts")).toBeVisible();

    await feeGrantsPage.button("Add discount").click();
    const dialog = feeGrantsPage.dialog("Add a discount");
    await feeGrantsPage.pickStudent(dialog, "Ayesha", "Ayesha Khan");
    await dialog.getByRole("combobox", { name: "Session", exact: true }).click();
    await feeGrantsPage.option("2026-27").click();
    await dialog.getByLabel("Name", { exact: true }).fill("Sibling discount");
    await dialog.getByLabel("Value", { exact: true }).fill("150");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    // The server's own rule is the client's too: a percent over 100 is refused before it is sent.
    await expect(
      dialog.getByText("Enter a positive value (a percent cannot exceed 100)."),
    ).toBeVisible();
    await dialog.getByLabel("Value", { exact: true }).fill("10");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();

    const granted = feeGrantsPage.row("Discounts", "Sibling discount");
    await expect(granted).toContainText("10%");
    await expect(granted).toContainText("Ayesha Khan");
    await expect(granted).toContainText("Pending");
    await expect(granted).toContainText("Someone else must approve this");
    await expect(granted.getByRole("button")).toHaveCount(0);
    expect(discounts).toHaveLength(1);
  });

  test("approves one discount and rejects another that a colleague added", async ({
    page,
    mockApi,
    feeGrantsPage,
    signedIn: _signedIn,
  }) => {
    const waiting = (name: string) =>
      buildFeeDiscount({
        student: ayesha.id,
        academic_session: session.id,
        name,
        status: "pending",
        approved_by: null,
        reason: "Second child enrolled",
      });
    const { discounts } = stubGrantsApi(mockApi, {
      discounts: [waiting("Sibling discount"), waiting("Staff discount")],
    });
    await feeGrantsPage.goto();

    const first = feeGrantsPage.row("Discounts", "Sibling discount");
    await first.getByRole("button", { name: "Approve Sibling discount" }).click();
    const approve = feeGrantsPage.approveDialog("Sibling discount");
    await expect(approve).toContainText("Second child enrolled");
    const approved = page.waitForRequest((r) => isApiCall(r, "POST", DISCOUNT_APPROVE_PATH));
    await approve.getByRole("button", { name: "Approve", exact: true }).click();
    expect((await approved).postDataJSON()).toEqual({ updated_at: discounts[0]?.updated_at });
    await expect(first).toContainText("Active");

    const second = feeGrantsPage.row("Discounts", "Staff discount");
    await second.getByRole("button", { name: "Reject Staff discount" }).click();
    const reject = feeGrantsPage.dialog("Reject Staff discount");
    await reject.getByLabel("Reason", { exact: true }).fill("Not on the staff list");
    await reject.getByRole("button", { name: "Reject", exact: true }).click();
    await expect(second).toContainText("Rejected");
    await expect(second).toContainText("Reason: Not on the staff list");
    await expect(second.getByRole("button")).toHaveCount(0);
  });

  test("is refused approving a discount that changed after the page loaded", async ({
    mockApi,
    feeGrantsPage,
    signedIn: _signedIn,
  }) => {
    const { discounts } = stubGrantsApi(mockApi, {
      discounts: [buildFeeDiscount({ student: ayesha.id, status: "pending", approved_by: null })],
    });
    await feeGrantsPage.goto();
    const row = feeGrantsPage.row("Discounts", "Sibling discount");
    await expect(row).toContainText("10%");

    const [discount] = discounts;
    if (!discount) throw new Error("the seeded discount is missing");
    Object.assign(discount, { value: "50.00", updated_at: "2026-10-02T00:00:00Z" });
    await row.getByRole("button", { name: "Approve Sibling discount" }).click();
    const dialog = feeGrantsPage.approveDialog("Sibling discount");
    await dialog.getByRole("button", { name: "Approve", exact: true }).click();

    await expect(dialog.getByRole("alert")).toContainText("This changed since you opened it.");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(row).toContainText("50%");
    await expect(row).toContainText("Pending");
  });

  test("revokes an active discount with a reason", async ({
    page,
    mockApi,
    feeGrantsPage,
    signedIn: _signedIn,
  }) => {
    stubGrantsApi(mockApi, { discounts: [buildFeeDiscount({ student: ayesha.id })] });
    await feeGrantsPage.goto();
    const granted = feeGrantsPage.row("Discounts", "Sibling discount");

    // Revoke needs a reason; the row reloads as revoked and offers no second Revoke.
    await granted.getByRole("button", { name: REVOKE_BUTTON }).click();
    const revoke = feeGrantsPage.dialog("Revoke Sibling discount");
    await revoke.getByRole("button", { name: "Revoke discount", exact: true }).click();
    await expect(revoke.getByText("This field is required.")).toBeVisible();
    await revoke.getByLabel("Reason", { exact: true }).fill("Sibling left the school");
    const request = page.waitForRequest((r) => isApiCall(r, "POST", REVOKE_PATH));
    await revoke.getByRole("button", { name: "Revoke discount", exact: true }).click();
    expect((await request).postDataJSON()).toEqual({ reason: "Sibling left the school" });
    await expect(granted).toContainText("Revoked");
    await expect(granted.getByRole("button", { name: REVOKE_BUTTON })).toHaveCount(0);
  });

  test("waives a pending fine, and offers no Waive on one already invoiced", async ({
    page,
    mockApi,
    feeGrantsPage,
    signedIn: _signedIn,
  }) => {
    stubGrantsApi(mockApi, {
      fines: [
        buildFeeFine({ student: ayesha.id, fee_head: fineHead.id, reason: "Overdue library book" }),
        buildFeeFine({
          student: ayesha.id,
          fee_head: fineHead.id,
          reason: "Broken window",
          status: "invoiced",
        }),
      ],
    });
    await feeGrantsPage.gotoTab("fines");
    await expect(feeGrantsPage.table("Fines")).toBeVisible();
    await expect(feeGrantsPage.row("Fines", "Broken window")).toContainText("Invoiced");
    await expect(
      feeGrantsPage.row("Fines", "Broken window").getByRole("button", { name: /^Waive/ }),
    ).toHaveCount(0);

    await feeGrantsPage
      .row("Fines", "Overdue library book")
      .getByRole("button", { name: "Waive fine for Ayesha Khan" })
      .click();
    const dialog = feeGrantsPage.dialog("Waive fine for Ayesha Khan");
    await dialog.getByLabel("Reason", { exact: true }).fill("Family hardship");
    const request = page.waitForRequest((r) => isApiCall(r, "POST", WAIVE_PATH));
    await dialog.getByRole("button", { name: "Waive fine", exact: true }).click();
    expect((await request).postDataJSON()).toEqual({ reason: "Family hardship" });
    await expect(feeGrantsPage.row("Fines", "Overdue library book")).toContainText("Waived");
  });

  test("is refused waiving a fine that was invoiced after the page loaded", async ({
    mockApi,
    feeGrantsPage,
    signedIn: _signedIn,
  }) => {
    const { fines } = stubGrantsApi(mockApi, {
      fines: [buildFeeFine({ student: ayesha.id, fee_head: fineHead.id })],
    });
    await feeGrantsPage.gotoTab("fines");
    const row = feeGrantsPage.row("Fines", "Overdue library book");
    await expect(row).toBeVisible();

    // The fine is folded onto an invoice elsewhere while the page is open: the server refuses.
    const [fine] = fines;
    if (!fine) throw new Error("the seeded fine is missing");
    fine.status = "invoiced";
    await row.getByRole("button", { name: "Waive fine for Ayesha Khan" }).click();
    const dialog = feeGrantsPage.dialog("Waive fine for Ayesha Khan");
    await dialog.getByLabel("Reason", { exact: true }).fill("Family hardship");
    await dialog.getByRole("button", { name: "Waive fine", exact: true }).click();
    await expect(dialog.getByText(/This fine is invoiced\. Only a pending fine/)).toBeVisible();
    await expect(dialog).toBeVisible();
  });

  test("moves a scholarship on, and ending it asks for notes", async ({
    page,
    mockApi,
    feeGrantsPage,
    signedIn: _signedIn,
  }) => {
    stubGrantsApi(mockApi, {
      scholarships: [
        buildFeeScholarship({
          student: ayesha.id,
          academic_session: session.id,
          name: "Merit award",
          status: "approved",
        }),
      ],
    });
    await feeGrantsPage.gotoTab("scholarships");
    const row = feeGrantsPage.row("Scholarships", "Merit award");
    await expect(row).toContainText("Approved");
    // From approved only Activate and Revoke are offered: no way to skip ahead to End.
    await expect(row.getByRole("button", { name: /^End/ })).toHaveCount(0);

    await row.getByRole("button", { name: "Activate: Merit award" }).click();
    const activate = feeGrantsPage.dialog("Activate: Merit award");
    const activated = page.waitForRequest((r) => isApiCall(r, "PATCH", SCHOLARSHIP_PATH));
    await activate.getByRole("button", { name: "Confirm", exact: true }).click();
    expect((await activated).postDataJSON()).toEqual({ status: "active" });
    await expect(row).toContainText("Active");

    await row.getByRole("button", { name: "End: Merit award" }).click();
    const end = feeGrantsPage.dialog("End: Merit award");
    await end.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(end.getByText("This field is required.")).toBeVisible();
    await end.getByLabel("Notes (required)", { exact: true }).fill("Family withdrew mid-year");
    await end.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(row).toContainText("Ended");
    // Ended is final: nothing is offered from here.
    await expect(row.getByRole("button")).toHaveCount(0);
  });
});

test.describe("a fine-only viewer", () => {
  test.use({
    authUser: buildUser({
      roles: [buildRole({ slug: "school_admin", name: "School admin" })],
      permissions: ["fees.fine.view"],
    }),
  });

  test("lands on Grants with only the Fines tab", async ({
    mockApi,
    feeGrantsPage,
    signedIn: _signedIn,
  }) => {
    stubGrantsApi(mockApi, {
      fines: [buildFeeFine({ student: ayesha.id, fee_head: fineHead.id })],
    });
    await feeGrantsPage.goto();

    await expect(feeGrantsPage.table("Fines")).toBeVisible();
    await expect(feeGrantsPage.tab("Fines")).toBeVisible();
    await expect(feeGrantsPage.tab("Discounts")).toHaveCount(0);
    await expect(feeGrantsPage.tab("Scholarships")).toHaveCount(0);
  });
});
