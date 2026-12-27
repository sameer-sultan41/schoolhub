import { LOCALE_COOKIE_NAME } from "@/constants";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { dialogOverflow } from "@/lib/overflow";
import { buildUser, ORG_IDS, SCHOOL_ADMIN_PERMISSIONS } from "@/data/factories";
import {
  buildAcademicSession,
  buildCampus,
  buildStudent,
  ID_CARDS_JOB_ID,
  jobsModule,
  schoolOrganizationModule,
  STUDENT_EXPORT_JOB_ID,
  STUDENT_IMPORT_CHECK_JOB_ID,
  STUDENT_IMPORT_JOB_ID,
  studentsModule,
} from "@/mocks";

/**
 * The `/students` bulk operations — Export CSV, Import CSV and batch ID cards — against a
 * stubbed API.
 *
 * What this proves is the dashboard's half: the right request goes out, the job is watched,
 * and a file download or a per-row result reaches the user. The job itself (parsing,
 * validation, the generated file) is the API's own test suite's job; the stub returns
 * whatever it was told to.
 */

const campuses = [buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" })];

function directory() {
  return [
    buildStudent({
      id: "student-0001",
      admission_number: "2026-0001",
      first_name: "Ayesha",
      last_name: "Khan",
    }),
    buildStudent({
      id: "student-0002",
      admission_number: "2026-0002",
      first_name: "Bilal",
      last_name: "Ahmed",
    }),
  ];
}

/**
 * A storage download, fulfilled the way real storage serves a presigned one:
 * `core/files/services.py` signs it with `Content-Disposition: attachment`. A cross-origin
 * `<a download>` ignores the attribute, so that header is what makes Chromium emit the
 * `download` event reliably.
 */
function attachment(filename: string, contentType: string, body: string) {
  return {
    status: 200,
    contentType,
    headers: { "content-disposition": `attachment; filename="${filename}"` },
    body,
  };
}

test.describe("students bulk operations", () => {
  test.describe("with the bulk keys", () => {
    test.use({
      authUser: buildUser({
        permissions: [
          ...SCHOOL_ADMIN_PERMISSIONS,
          "students.student.export",
          "students.student.import",
          "students.id-card.generate",
        ],
      }),
    });

    test("Export CSV downloads the student list once the export job succeeds", async ({
      page,
      mockApi,
      signedIn: _signedIn,
      studentsPage,
    }) => {
      const fileUrl = "https://storage.e2e.test/objects/6b1d4c7e-students-export.bin";
      mockApi.use(
        schoolOrganizationModule({ campuses, houses: [] }),
        studentsModule({ students: directory() }),
        jobsModule({
          jobs: {
            [STUDENT_EXPORT_JOB_ID]: [
              { status: "running", progress: 0 },
              { status: "succeeded", progress: 100, result: { result_file_id: "file-students" } },
            ],
          },
          downloadRoute: "student-exports",
          files: [{ id: "file-students", downloadUrl: fileUrl }],
        }),
      );
      await page.route(fileUrl, (route) =>
        route.fulfill(attachment("students-export.csv", "text/csv", "admission_number\n")),
      );
      await studentsPage.goto();
      await expect(studentsPage.row("Ayesha Khan")).toBeVisible();

      const downloadPromise = page.waitForEvent("download");
      await studentsPage.exportCsvButton.click();
      const download = await downloadPromise;

      expect(download.url()).toBe(fileUrl);
    });

    const importFile = {
      name: "students.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("first_name,last_name\nZara,Hussain\nAyesha,Siddiqui\n"),
    };
    const problem = "This class has no active section with this name at this campus.";
    const checked = {
      check_only: true,
      total: 3,
      succeeded: 2,
      failed: 1,
      errors: [{ row: "3", field: "section", issue: problem }],
      errors_total: 1,
      notes: [],
      notes_total: 0,
      skipped: 0,
      skipped_rows: [],
      guardians_created: 1,
      guardians_linked: 1,
    };
    const session = buildAcademicSession();

    /** The mocked API of an import whose check finds two rows ready and one with a problem. */
    function importApi(uploads: string[], check: Record<string, unknown> = checked) {
      return [
        schoolOrganizationModule({ campuses, houses: [], academicSessions: [session] }),
        studentsModule({
          students: directory(),
          onImportRequested: (body) => uploads.push(body),
        }),
        jobsModule({
          jobs: {
            [STUDENT_IMPORT_CHECK_JOB_ID]: [{ status: "succeeded", progress: 100, result: check }],
            [STUDENT_IMPORT_JOB_ID]: [
              { status: "succeeded", progress: 100, result: { ...checked, check_only: false } },
            ],
          },
        }),
      ] as const;
    }

    test("Import checks the file, shows its problems, then imports the ready rows", async ({
      page,
      mockApi,
      signedIn: _signedIn,
      studentsPage,
    }) => {
      const uploads: string[] = [];
      mockApi.use(...importApi(uploads));
      await studentsPage.goto();
      await studentsPage.importCsvButton.click();
      const dialog = studentsPage.importDialog;

      const template = page.waitForEvent("download");
      await dialog.getByRole("button", { name: "Download template" }).click();
      expect((await template).suggestedFilename()).toBe("student-import-template.xlsx");

      await dialog.getByRole("combobox", { name: "Date format" }).click();
      await page.getByRole("option", { name: /^DD\/MM\/YYYY/ }).click();
      await studentsPage.importFileInput.setInputFiles(importFile);
      await studentsPage.importSubmit.click();

      await expect(dialog.getByText("2 ready to import")).toBeVisible();
      await expect(
        dialog.getByRole("row").filter({ hasText: problem }).getByRole("cell"),
      ).toHaveText(["3", "section", problem]);
      const list = page.waitForEvent("download");
      await dialog.getByRole("button", { name: "Download list" }).click();
      expect((await list).suggestedFilename()).toBe("import-report.csv");

      await expect(studentsPage.importConfirm).toHaveText("Import 2 students");
      await studentsPage.importConfirm.click();
      await expect(dialog.getByText("2 imported")).toBeVisible();

      expect(uploads).toHaveLength(2);
      for (const [index, mode] of ["check", "save"].entries()) {
        expect(uploads[index]).toMatch(new RegExp(`name="mode"\\s+${mode}\\s`));
        expect(uploads[index]).toMatch(/name="date_format"\s+dmy\s/);
        expect(uploads[index]).toContain(session.id);
      }
    });

    test("a long report leaves the Import button on the screen", async ({
      mockApi,
      signedIn: _signedIn,
      studentsPage,
    }) => {
      const errors = Array.from({ length: 100 }, (_, index) => ({
        row: String(index + 2),
        field: "section",
        issue: problem,
      }));
      mockApi.use(...importApi([], { ...checked, failed: 100, errors, errors_total: 100 }));
      await studentsPage.goto();
      await studentsPage.importCsvButton.click();
      await studentsPage.importFileInput.setInputFiles(importFile);
      await studentsPage.importSubmit.click();

      await expect(studentsPage.importDialog.getByRole("row")).toHaveCount(101);
      await expect(studentsPage.importConfirm).toBeInViewport({ ratio: 1 });
    });

    test("the import fits a phone, in Urdu and right to left", async ({
      page,
      mockApi,
      signedIn: _signedIn,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page
        .context()
        .addCookies([{ name: LOCALE_COOKIE_NAME, value: "ur", url: env.DASHBOARD_URL }]);
      mockApi.use(...importApi([]));
      await page.goto("/students?import=1");
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

      // `bulkImport` in `messages/ur.json`.
      const urdu = {
        check: "\u0641\u0627\u0626\u0644 \u0686\u06CC\u06A9 \u06A9\u0631\u06CC\u06BA",
        startAgain:
          "\u062F\u0648\u0628\u0627\u0631\u06C1 \u0634\u0631\u0648\u0639 \u06A9\u0631\u06CC\u06BA",
      };
      const dialog = page.getByRole("dialog");
      await dialog.locator('input[type="file"]').setInputFiles(importFile);
      await dialog.getByRole("button", { name: urdu.check, exact: true }).click();
      await expect(dialog.getByText(problem)).toBeVisible();
      const confirm = dialog.getByRole("button", { name: /2/ });
      await expect(confirm).toBeInViewport({ ratio: 1 });
      expect(await dialogOverflow(dialog)).toBeLessThanOrEqual(0);

      await confirm.click();
      await expect(confirm).toHaveCount(0);
      await expect(
        dialog.getByRole("button", { name: urdu.startAgain, exact: true }),
      ).toBeInViewport({ ratio: 1 });
    });

    test("Generate ID cards sends the selected students and downloads the PDF", async ({
      page,
      mockApi,
      signedIn: _signedIn,
      studentsPage,
    }) => {
      const fileUrl = "https://storage.e2e.test/objects/c94a0f52-id-cards.bin";
      const requested: string[][] = [];
      mockApi.use(
        schoolOrganizationModule({ campuses, houses: [] }),
        studentsModule({
          students: directory(),
          onIdCardsRequested: (ids) => requested.push(ids),
        }),
        jobsModule({
          jobs: {
            [ID_CARDS_JOB_ID]: [
              { status: "running", progress: 40 },
              {
                status: "succeeded",
                progress: 100,
                result: { result_file_id: "file-id-cards", count: 2 },
              },
            ],
          },
          downloadRoute: "id-card-batches",
          files: [{ id: "file-id-cards", downloadUrl: fileUrl }],
        }),
      );
      await page.route(fileUrl, (route) =>
        route.fulfill(attachment("id-cards.pdf", "application/pdf", "%PDF-1.4\n")),
      );
      await studentsPage.goto();
      await expect(studentsPage.row("Ayesha Khan")).toBeVisible();

      // Nothing selected, nothing to generate: the button only appears with a selection.
      await expect(studentsPage.idCardsButton).toHaveCount(0);
      await studentsPage.selectRow("Ayesha Khan").click();
      await studentsPage.selectRow("Bilal Ahmed").click();
      await expect(studentsPage.idCardsButton).toHaveText("Generate ID cards (2)");

      const downloadPromise = page.waitForEvent("download");
      await studentsPage.idCardsButton.click();
      const download = await downloadPromise;

      expect(download.url()).toBe(fileUrl);
      // One request, carrying both ids (sorted: the order is the table's, not the click's).
      expect(requested.map((ids) => [...ids].sort())).toEqual([["student-0001", "student-0002"]]);
      await expect(page.getByText("ID cards ready (2)")).toBeVisible();
    });
  });

  test("a user without the bulk keys sees Export and Import disabled and no ID-card button", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    studentsPage,
  }) => {
    // The OUTER describe, so `signedIn`'s default `authUser` applies unmodified —
    // `SCHOOL_ADMIN_PERMISSIONS` (`e2e/src/data/factories.ts`). That constant is a
    // nav-filtering subset, not the real `school_admin` role, which does hold all three keys
    // (`STUDENT_IO` in `apps/api/apps/student_management/permissions.py`) — this proves the
    // gate, not a role.
    mockApi.use(
      schoolOrganizationModule({ campuses, houses: [] }),
      studentsModule({ students: directory() }),
    );
    await studentsPage.goto();
    await expect(studentsPage.row("Ayesha Khan")).toBeVisible();

    // A button is also disabled while permissions are still loading ("Checking your
    // permissions…"), so wait for the denial's own explanation, which only shows once the
    // user is known.
    await expect(page.getByTitle("You don't have permission to export students.")).toBeVisible();
    await expect(page.getByTitle("You don't have permission to import students.")).toBeVisible();
    await expect(studentsPage.exportCsvButton).toBeDisabled();
    await expect(studentsPage.importCsvButton).toBeDisabled();

    // A selection alone must not surface the button — the permission gates it.
    await studentsPage.selectRow("Ayesha Khan").click();
    await expect(studentsPage.selectRow("Ayesha Khan")).toBeChecked();
    await expect(studentsPage.idCardsButton).toHaveCount(0);
  });
});
