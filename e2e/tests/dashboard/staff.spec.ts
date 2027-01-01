import { expect, test } from "@/fixtures";
import { buildUser, SCHOOL_ADMIN_PERMISSIONS } from "@/data/factories";
import {
  buildAssignableRole,
  buildCampus,
  buildDesignation,
  buildStaff,
  filesModule,
  jobsModule,
  schoolOrganizationModule,
  staffModule,
  STAFF_EXPORT_JOB_ID,
  STAFF_IMPORT_JOB_ID,
} from "@/mocks";

/**
 * The `/staff` directory's add / edit / exit journeys, against a stubbed API.
 *
 * What this proves is the dashboard's half: the dialogs send the right request and the
 * table reflects the response. Whether the server accepts it (validation, §11 domain
 * rules, tenant scoping) is the API's own test suite and the `live` lane's job — the stub
 * here returns whatever it was told to.
 */

const campus = buildCampus({ id: "campus-main", name: "Main Campus" });
const designation = buildDesignation({ id: "designation-teacher", name: "Teacher" });

const PHOTO_URL = "https://storage.e2e.test/tenants/e2e/staff.photo/ayesha.png";
// A 1×2 (portrait) PNG — non-square, so the test can prove the photo is cropped to the
// circle rather than squashed into it.
const PNG_1X2 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAIAAAAW4yFwAAAAEElEQVR4nGPQyr/BcCNfCwALkALjSLKGVwAAAABJRU5ErkJggg==",
  "base64",
);

function directory() {
  return [
    buildStaff({
      id: "staff-ayesha",
      first_name: "Ayesha",
      last_name: "Khan",
      campus_id: campus.id,
      campus_name: campus.name,
      designation_id: designation.id,
      designation_name: designation.name,
      phone: "+92-300-1111111",
      photo_url: PHOTO_URL,
    }),
    buildStaff({
      id: "staff-bilal",
      first_name: "Bilal",
      last_name: "Ahmed",
      campus_id: campus.id,
      campus_name: campus.name,
      staff_type: "non_teaching",
      phone: "+92-300-2222222",
    }),
  ];
}

test.describe("staff directory", () => {
  test.beforeEach(async ({ page, mockApi, signedIn: _signedIn, staffPage }) => {
    // Registered after `signedIn`'s dashboard-home stubs, so these `/staff` and
    // `/campuses` handlers win (MockApi prefers the most recently registered route).
    mockApi.use(
      schoolOrganizationModule({ campuses: [campus] }),
      staffModule({ staff: directory(), designations: [designation] }),
    );
    // Storage is not the API, so MockApi never sees the photo request — serve it here.
    await page.route(PHOTO_URL, (route) =>
      route.fulfill({ status: 200, contentType: "image/png", body: PNG_1X2 }),
    );
    await staffPage.goto();
    await expect(staffPage.row("Ayesha Khan")).toBeVisible();
  });

  test("adds a staff member and shows them in the directory", async ({ page, staffPage }) => {
    await staffPage.addMemberButton.click();
    await expect(staffPage.formDialog).toHaveAccessibleName("Add staff member");

    await staffPage.fillRequiredFields({
      firstName: "Zara",
      lastName: "Hussain",
      staffType: "Teaching",
      campus: "Main Campus",
      joiningDate: "2026-09-01",
      phone: "+92-300-3333333",
    });
    await staffPage.chooseOption("Designation", "Teacher");

    const create = page.waitForRequest(
      (request) =>
        request.method() === "POST" && new URL(request.url()).pathname.endsWith("/staff"),
    );
    await staffPage.addSubmit.click();

    expect((await create).postDataJSON()).toEqual({
      first_name: "Zara",
      last_name: "Hussain",
      staff_type: "teaching",
      campus_id: campus.id,
      designation_id: designation.id,
      joining_date: "2026-09-01",
      phone: "+92-300-3333333",
    });
    await expect(page.getByText("Staff member added")).toBeVisible();
    await expect(staffPage.formDialog).toBeHidden();
    await expect(staffPage.row("Zara Hussain")).toBeVisible();
  });

  test("edits a staff member from a pre-filled form", async ({ page, staffPage }) => {
    await staffPage.rowAction("Ayesha Khan", "Edit");
    await expect(staffPage.formDialog).toHaveAccessibleName("Edit staff member");

    // Every field comes from the fetched record — including the two required selects,
    // which used to come up blank (Radix Select read its not-yet-populated native
    // <select> back as "") and made Save fail validation.
    await expect(staffPage.field("First name")).toHaveValue("Ayesha");
    await expect(staffPage.select("Staff type")).toHaveText("Teaching");
    await expect(staffPage.select("Campus")).toHaveText("Main Campus");
    await expect(staffPage.select("Designation")).toHaveText("Teacher");

    await staffPage.field("Last name").fill("Siddiqui");
    await staffPage.field("Phone").fill("+92-300-9999999");

    const update = page.waitForRequest(
      (request) =>
        request.method() === "PATCH" &&
        new URL(request.url()).pathname.endsWith("/staff/staff-ayesha"),
    );
    await staffPage.saveChanges.click();

    expect((await update).postDataJSON()).toMatchObject({
      first_name: "Ayesha",
      last_name: "Siddiqui",
      phone: "+92-300-9999999",
      staff_type: "teaching",
      campus_id: campus.id,
      designation_id: designation.id,
    });
    await expect(page.getByText("Staff member updated")).toBeVisible();
    await expect(staffPage.formDialog).toBeHidden();
    await expect(staffPage.row("Ayesha Siddiqui")).toBeVisible();
    await expect(staffPage.row("Ayesha Khan")).toHaveCount(0);
  });

  test("exits a staff member, who then leaves the active directory", async ({
    page,
    staffPage,
  }) => {
    await staffPage.rowAction("Bilal Ahmed", "Exit");
    await expect(staffPage.exitDialog).toHaveAccessibleName("Exit staff member");

    await staffPage.exitField("Exit date").fill("2026-09-10");
    await staffPage.exitField("Exit reason").fill("Relocated to another city");

    const exit = page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        new URL(request.url()).pathname.endsWith("/staff/staff-bilal:exit"),
    );
    await staffPage.confirmExit.click();

    expect((await exit).postDataJSON()).toEqual({
      exit_date: "2026-09-10",
      exit_reason: "Relocated to another city",
    });
    await expect(page.getByText("Staff member exited")).toBeVisible();
    await expect(staffPage.exitDialog).toBeHidden();
    // The directory defaults to the "Active Users" filter, so an exited member drops out
    // of it on the refetch — and nobody else does.
    await expect(staffPage.row("Bilal Ahmed")).toHaveCount(0);
    await expect(staffPage.row("Ayesha Khan")).toBeVisible();
  });

  test("shows a staff member's photo, and initials for one without", async ({ staffPage }) => {
    const photo = staffPage.rowPhoto("Ayesha Khan");
    await expect(photo).toHaveAttribute("src", PHOTO_URL);
    await expect
      .poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalHeight))
      .toBe(2);
    // Cropped to the circle, not stretched: a portrait photo keeps its proportions.
    await expect
      .poll(() => photo.evaluate((image: HTMLImageElement) => getComputedStyle(image).objectFit))
      .toBe("cover");

    await expect(staffPage.rowPhoto("Bilal Ahmed")).toHaveCount(0);
    await expect(staffPage.row("Bilal Ahmed").getByText("BA")).toBeVisible();
  });

  test.describe("with delete permission", () => {
    const viewer = buildUser({
      permissions: [...SCHOOL_ADMIN_PERMISSIONS, "staff.staff.delete"],
    });
    test.use({ authUser: viewer });

    test("deletes a staff member added by mistake, from their sheet", async ({
      page,
      staffPage,
    }) => {
      await staffPage.row("Bilal Ahmed").click();
      await staffPage
        .detailSheet("Bilal Ahmed")
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      const dialog = staffPage.deleteDialog("Bilal Ahmed");
      await expect(dialog).toContainText("use Exit instead");

      const deleted = page.waitForRequest(
        (request) =>
          request.method() === "DELETE" &&
          new URL(request.url()).pathname.endsWith("/staff/staff-bilal"),
      );
      await dialog.getByRole("button", { name: "Delete" }).click();
      await deleted;

      await expect(page.getByText("Bilal Ahmed deleted.")).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(staffPage.row("Bilal Ahmed")).toHaveCount(0);
      await expect(staffPage.row("Ayesha Khan")).toBeVisible();
    });

    test("shows why a deletion is refused, and never offers the viewer's own record", async ({
      page,
      mockApi,
      staffPage,
    }) => {
      const blocker = "This staff member is set as a house master. Reassign that house first.";
      mockApi.use(
        staffModule({
          staff: directory().map((member) =>
            member.id === "staff-ayesha" ? { ...member, user_id: viewer.id } : member,
          ),
          designations: [designation],
          deleteBlocker: blocker,
        }),
      );
      await staffPage.goto();

      await staffPage.rowAction("Bilal Ahmed", "Delete");
      const dialog = staffPage.deleteDialog("Bilal Ahmed");
      await dialog.getByRole("button", { name: "Delete" }).click();

      await expect(dialog).toContainText(`Cannot delete this staff member. ${blocker}`);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(staffPage.row("Bilal Ahmed")).toBeVisible();
      await expect(page.getByRole("button", { name: "Delete Ayesha Khan" })).toHaveCount(0);
    });
  });

  test.describe("with export/import permission", () => {
    test.use({
      authUser: buildUser({
        permissions: [...SCHOOL_ADMIN_PERMISSIONS, "staff.staff.export", "staff.staff.import"],
      }),
    });

    test("Export CSV downloads the staff list once the export job succeeds", async ({
      page,
      mockApi,
      staffPage,
    }) => {
      mockApi.use(
        jobsModule({
          jobs: {
            [STAFF_EXPORT_JOB_ID]: [
              { status: "running", progress: 0 },
              { status: "succeeded", progress: 100, result: { result_file_id: "file-export-1" } },
            ],
          },
          // An opaque, storage-key-shaped name, as the presigner returns it. This asserts a
          // download happens, not its name — `Content-Disposition` names it in production.
          downloadRoute: "staff-exports",
          files: [
            {
              id: "file-export-1",
              downloadUrl: "https://storage.e2e.test/objects/8f3c2e10-export.bin",
            },
          ],
        }),
      );
      await page.route("https://storage.e2e.test/objects/8f3c2e10-export.bin", (route) =>
        route.fulfill({ status: 200, contentType: "text/csv", body: "employee_number\n" }),
      );

      const downloadPromise = page.waitForEvent("download");
      await staffPage.exportCsvButton.click();
      const download = await downloadPromise;

      expect(download.url()).toBe("https://storage.e2e.test/objects/8f3c2e10-export.bin");
    });

    test("Import CSV shows the per-row result once the import job succeeds", async ({
      mockApi,
      staffPage,
    }) => {
      mockApi.use(
        jobsModule({
          jobs: {
            [STAFF_IMPORT_JOB_ID]: [
              {
                status: "succeeded",
                progress: 100,
                result: {
                  total: 2,
                  succeeded: 1,
                  failed: 1,
                  errors: [{ row: "2", field: "campus_code", issue: "Unknown campus code 'ZZZ'." }],
                },
              },
            ],
          },
        }),
      );

      await staffPage.importCsvButton.click();
      await staffPage.importFileInput.setInputFiles({
        name: "staff.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("first_name,last_name,campus_code\nA,B,ZZZ\nC,D,MAIN"),
      });
      await staffPage.importSubmit.click();

      await expect(staffPage.importDialog.getByText("Unknown campus code 'ZZZ'.")).toBeVisible();
    });
  });

  test.describe("roles", () => {
    test.use({
      authUser: buildUser({ permissions: [...SCHOOL_ADMIN_PERMISSIONS, "staff.staff.update"] }),
    });

    test("invites someone with a first role, then gives and removes another", async ({
      page,
      mockApi,
      staffPage,
    }) => {
      const name = "Bilal Ahmed";
      mockApi.use(
        staffModule({
          staff: directory(),
          designations: [designation],
          campusNames: { [campus.id]: campus.name },
          assignableRoles: [
            buildAssignableRole({ id: "role-hr", name: "HR staff" }),
            buildAssignableRole({ id: "role-library", slug: "librarian", name: "Librarian" }),
            buildAssignableRole({
              id: "role-teacher",
              slug: "teacher",
              name: "Teacher",
              grantable_scopes: [],
            }),
          ],
        }),
      );
      await staffPage.row(name).getByText(name).click();

      await staffPage.sendInvitation(name).click();
      const invite = staffPage.inviteDialog(name);
      await staffPage.pickIn(invite, "Role", "HR staff");
      const invited = page.waitForRequest((request) =>
        request.url().endsWith("staff-bilal:invite"),
      );
      await invite.getByRole("button", { name: "Send invitation" }).click();
      expect((await invited).postDataJSON()).toEqual({
        roles: [{ role_id: "role-hr", scope: "all" }],
      });

      const roles = staffPage.rolesOf(name);
      await expect(roles.getByText("HR staff")).toBeVisible();

      await roles.getByRole("button", { name: "Add role" }).click();
      const give = staffPage.giveRoleDialog(name);
      await give.getByRole("combobox", { name: "Role", exact: true }).click();
      await expect(page.getByRole("option", { name: "Teacher" })).toBeDisabled();
      await page.getByRole("option", { name: "Librarian" }).click();
      await staffPage.pickIn(give, "Covers", "One campus");
      await staffPage.pickIn(give, "Campus", "Main Campus");
      const given = page.waitForRequest(
        (request) => request.method() === "POST" && request.url().endsWith("/staff-bilal/roles"),
      );
      await give.getByRole("button", { name: "Save" }).click();
      expect((await given).postDataJSON()).toEqual({
        role_id: "role-library",
        scope: "campus",
        campus_id: campus.id,
      });
      await expect(give).toBeHidden();
      await expect(roles.getByText("Librarian")).toBeVisible();
      await expect(roles.getByText("Main Campus")).toBeVisible();

      await roles.getByRole("button", { name: "Remove HR staff" }).click();
      await staffPage
        .removeRoleDialog("HR staff")
        .getByRole("button", { name: "Remove role" })
        .click();
      await expect(roles.getByText("HR staff")).toBeHidden();
      await expect(roles.getByText("Librarian")).toBeVisible();
    });
  });

  test("a school_admin (RECORD_MANAGERS, not STAFF_IO) sees Export CSV and Import CSV disabled", async ({
    staffPage,
  }) => {
    // Back in the OUTER describe, so `signedIn`'s default `authUser` — `buildUser()`,
    // `SCHOOL_ADMIN_PERMISSIONS` (`e2e/src/data/factories.ts`) — applies unmodified.
    // No extra setup needed; this proves the real default, not a contrived one.
    await expect(staffPage.exportCsvButton).toBeDisabled();
    await expect(staffPage.importCsvButton).toBeDisabled();
  });

  test.describe("as someone who manages staff documents", () => {
    test.use({
      authUser: buildUser({
        permissions: [
          ...SCHOOL_ADMIN_PERMISSIONS,
          "staff.document.view",
          "staff.document.create",
          "staff.document.verify",
        ],
      }),
    });

    test("uploads a document to a staff member's record and verifies it", async ({
      page,
      mockApi,
      staffPage,
    }) => {
      const uploadUrl = "https://files.example.test/staff-document";
      mockApi.use(jobsModule(), filesModule({ uploadUrl }));
      await page.route(uploadUrl, (route) => route.fulfill({ status: 200 }));

      const name = "Bilal Ahmed";
      await staffPage.row(name).getByText(name).click();
      const sheet = staffPage.detailSheet(name);
      await sheet.getByRole("tab", { name: "Documents" }).click();
      await sheet.getByRole("button", { name: "Upload document" }).click();

      const dialog = page.getByRole("dialog", { name: "Upload document" });
      await dialog.getByLabel("File").setInputFiles({
        name: "contract.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4"),
      });
      await expect(dialog.getByText("contract.pdf")).toBeVisible();
      await dialog.getByRole("textbox", { name: "Title" }).fill("Contract 2026");
      await dialog.getByRole("button", { name: "Save" }).click();
      await expect(sheet.getByText("Pending")).toBeVisible();

      await sheet.getByRole("button", { name: "Verify Contract 2026" }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Verify", exact: true })
        .click();
      await expect(sheet.getByText("Verified")).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Verify Contract 2026" })).toHaveCount(0);
    });
  });
});
