import { expect, test } from "@/fixtures";
import { buildUser, ORG_IDS, SCHOOL_ADMIN_PERMISSIONS } from "@/data/factories";
import {
  buildCampus,
  buildStudent,
  schoolOrganizationModule,
  studentRelationsModule,
  studentsModule,
} from "@/mocks";

/**
 * The `/students` directory's add / withdraw / delete journeys, plus a permission-gating check,
 * against a stubbed API.
 *
 * What this proves is the dashboard's half: the dialogs send the right request and the
 * table reflects the response. Whether the server accepts it (validation, §11 domain
 * rules, tenant scoping) is the API's own test suite and the `live` lane's job — the stub
 * here returns whatever it was told to.
 */

const campuses = [buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" })];

test.describe("students directory", () => {
  test.use({
    authUser: buildUser({
      permissions: [
        ...SCHOOL_ADMIN_PERMISSIONS,
        "students.student.create",
        "students.student.update",
        "students.student.withdraw",
      ],
    }),
  });

  test.beforeEach(async ({ signedIn: _signedIn, mockApi, studentsPage }) => {
    mockApi.use(
      schoolOrganizationModule({ campuses, houses: [] }),
      studentsModule({
        students: [buildStudent({ id: "student-0001", first_name: "Ayesha", last_name: "Khan" })],
      }),
      // This permission set grants `students.student.update`, so the creation stepper
      // advances past Profile to Emergency Contacts, which fetches this student's
      // existing contacts — without this, that request reaches no stub and the
      // `mockApi` fixture's own teardown check fails the test (confirmed on CI).
      studentRelationsModule({}),
    );
    await studentsPage.goto();
  });

  test("adds a student through the creation stepper", async ({ page, studentsPage }) => {
    await studentsPage.addStudentButton.click();
    await page.getByLabel(/first name/i).fill("Bilal");
    await page.getByLabel(/last name/i).fill("Ahmed");
    await page.getByLabel(/date of birth/i).fill("2013-02-14");
    await page.getByRole("combobox", { name: /gender/i }).click();
    await page.getByRole("option", { name: /^male$/i }).click();
    await page.getByRole("combobox", { name: /^campus$/i }).click();
    await page.getByRole("option", { name: "Main Campus" }).click();
    await page.getByLabel(/admission date/i).fill("2026-03-01");

    const request = page.waitForRequest(
      (r) => r.url().includes("/students") && r.method() === "POST",
    );
    // This permission set grants Profile + Emergency Contacts only (no guardian/
    // document/enrollment create permission) — Profile's own submit button reads
    // "Next" since a later step exists.
    await page.getByRole("button", { name: /^next$/i }).click();

    expect((await request).postDataJSON()).toMatchObject({
      first_name: "Bilal",
      last_name: "Ahmed",
      date_of_birth: "2013-02-14",
      gender: "male",
      campus_id: ORG_IDS.mainCampus,
      admission_date: "2026-03-01",
    });

    // Now on Emergency Contacts, the wizard's last step for this permission set —
    // closing here is a supported exit, not an abandoned operation.
    await page.getByRole("button", { name: /^finish$/i }).click();
    await expect(studentsPage.row("Bilal Ahmed")).toBeVisible();
  });

  test("withdraws a student, and the row leaves the (active-filtered) default view", async ({
    page,
    studentsPage,
  }) => {
    const request = page.waitForRequest((r) => r.url().includes("student-0001:withdraw"));
    await studentsPage.rowAction("Ayesha Khan", "Withdraw").click();
    await page.getByLabel(/reason/i).fill("Relocated to another city");
    await page.getByLabel(/effective date/i).fill("2026-03-15");
    await page.getByRole("button", { name: /^withdraw$/i }).click();

    expect((await request).postDataJSON()).toMatchObject({
      reason: "Relocated to another city",
      effective_date: "2026-03-15",
    });
    // The directory defaults to status=active — a withdrawn student drops out of it,
    // exactly as a resigned staff member drops out of /staff's own default filter.
    await expect(studentsPage.row("Ayesha Khan")).toHaveCount(0);
    // Switch the status filter to see it withdrawn, and confirm the action is gone there too.
    // Popover + checkbox, matching /staff's own Status filter — not a <select>. The
    // filter trigger's accessible name is "Filter by status", not the visible "Status"
    // text — that bare name is already the Status column's own sort button.
    await page.getByRole("button", { name: /filter by status/i }).click();
    await page.getByRole("checkbox", { name: /^all$/i }).click();
    await expect(studentsPage.row("Ayesha Khan").getByText(/withdrawn/i)).toBeVisible();
    await expect(studentsPage.rowAction("Ayesha Khan", "Withdraw")).toHaveCount(0);
  });
});

test.describe("deleting a student added by mistake", () => {
  test.use({
    authUser: buildUser({
      permissions: [
        ...SCHOOL_ADMIN_PERMISSIONS,
        "students.student.withdraw",
        "students.student.delete",
      ],
    }),
  });

  const students = [
    buildStudent({ id: "student-0001", first_name: "Ayesha", last_name: "Khan" }),
    buildStudent({ id: "student-0002", first_name: "Bilal", last_name: "Ahmed" }),
  ];

  test("removes them from the directory", async ({
    page,
    signedIn: _signedIn,
    mockApi,
    studentsPage,
  }) => {
    mockApi.use(schoolOrganizationModule({ campuses, houses: [] }), studentsModule({ students }));
    await studentsPage.goto();
    await studentsPage.rowAction("Ayesha Khan", "Delete").click();
    const dialog = studentsPage.deleteDialog("Ayesha Khan");
    await expect(dialog).toContainText("use Withdraw instead");

    const deleted = page.waitForRequest(
      (r) => r.method() === "DELETE" && r.url().endsWith("/students/student-0001"),
    );
    await dialog.getByRole("button", { name: "Delete" }).click();
    await deleted;

    await expect(page.getByText("Ayesha Khan deleted.")).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(studentsPage.row("Ayesha Khan")).toHaveCount(0);
    await expect(studentsPage.row("Bilal Ahmed")).toBeVisible();
  });

  test("shows what they still owe, and keeps them", async ({
    signedIn: _signedIn,
    mockApi,
    studentsPage,
  }) => {
    mockApi.use(
      schoolOrganizationModule({ campuses, houses: [] }),
      studentsModule({
        students,
        deleteBlocker: "1 fee invoice not fully paid, 4500.00 still owed",
      }),
    );
    await studentsPage.goto();
    await studentsPage.rowAction("Ayesha Khan", "Delete").click();
    const dialog = studentsPage.deleteDialog("Ayesha Khan");
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect(dialog).toContainText(
      "Cannot delete this student: 1 fee invoice not fully paid, 4500.00 still owed.",
    );
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(studentsPage.row("Ayesha Khan")).toBeVisible();
  });
});

test.describe("withdrawing a student with library books, for a withdrawal approver", () => {
  test.use({
    authUser: buildUser({
      permissions: [
        ...SCHOOL_ADMIN_PERMISSIONS,
        "students.student.withdraw",
        "students.withdrawal.approve",
      ],
    }),
  });

  test("shows what is owed, then withdraws once clearance is waived", async ({
    page,
    signedIn: _signedIn,
    mockApi,
    studentsPage,
  }) => {
    const blocker = "Cannot withdraw: 1 library book not returned: Emma (ACC-000001).";
    mockApi.use(
      schoolOrganizationModule({ campuses, houses: [] }),
      studentsModule({
        students: [buildStudent({ id: "student-0001", first_name: "Ayesha", last_name: "Khan" })],
        clearanceBlocker: blocker,
      }),
    );
    await studentsPage.goto();
    await studentsPage.rowAction("Ayesha Khan", "Withdraw").click();
    await page.getByLabel(/reason/i).fill("Relocated to another city");
    await page.getByLabel(/effective date/i).fill("2026-03-15");
    const waiver = page.getByRole("checkbox", { name: "Waive the clearance check" });
    await expect(waiver).toHaveCount(0);

    await page.getByRole("button", { name: /^withdraw$/i }).click();
    await expect(page.getByText(blocker)).toBeVisible();
    await expect(waiver).not.toBeChecked();

    const request = page.waitForRequest((r) => r.url().includes("student-0001:withdraw"));
    await waiver.check();
    await page.getByRole("button", { name: "Retry failed" }).click();

    expect((await request).postDataJSON()).toMatchObject({ waive_clearance: true });
    await expect(studentsPage.row("Ayesha Khan")).toHaveCount(0);
  });
});

test.describe("students directory, view-only permissions", () => {
  // SCHOOL_ADMIN_PERMISSIONS holds only `students.student.view` by default — confirmed
  // against e2e/src/data/factories.ts before writing this.
  test.use({ authUser: buildUser({ permissions: SCHOOL_ADMIN_PERMISSIONS }) });

  test("hides the withdraw action entirely for a user without the permission", async ({
    signedIn: _signedIn,
    mockApi,
    studentsPage,
  }) => {
    mockApi.use(
      schoolOrganizationModule({ campuses, houses: [] }),
      studentsModule({
        students: [buildStudent({ id: "student-0001", first_name: "Ayesha", last_name: "Khan" })],
      }),
    );
    await studentsPage.goto();
    await expect(studentsPage.row("Ayesha Khan")).toBeVisible();
    await expect(studentsPage.rowAction("Ayesha Khan", "Withdraw")).toHaveCount(0);
  });
});
