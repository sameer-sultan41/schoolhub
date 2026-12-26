import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { today, todaysSession } from "@/lib/live-attendance-register";
import { accountantSession } from "@/lib/live-fees";
import {
  activeStructure,
  generate,
  SETUP_MARGIN_MS,
  type LiveInvoice,
} from "@/lib/live-fees-scope";
import { awaitJobResult, LIVE_JOB_TIMEOUT_MS } from "@/lib/live-jobs";
import {
  buildImportFile,
  guardianIdsOf,
  importStudents,
  seedImportPlacement,
  studentsNamed,
} from "@/lib/live-student-import";

/**
 * Live lane — requires the real stack, seeded (`seed_e2e_data`; see
 * `tests/live/tenant-isolation.spec.ts`'s header for the run command).
 *
 * student-management.md §8: one file makes students ready for registers and invoices. An admin
 * checks a file with one bad row, imports the rest, and imports the same file again. The students
 * are then on today's register and in an invoice run, with nothing done to them by hand.
 *
 * They go into the session containing today (`todaysSession`), since a register reads the roster
 * of the session its date falls in. The campus, class and section are run-unique.
 *
 * Auth budget (`AuthEndpointThrottle`, e2e/AGENTS.md): **one** browser login and **no** refresh;
 * every screen after it is reached by a click. The API side uses the worker's cached sessions
 * (the admin's and the accountant's).
 *
 * Waits: five background jobs (check, import, check again, import again, invoices), each given
 * `LIVE_JOB_TIMEOUT_MS`.
 */
test.use({ storageState: { cookies: [], origins: [] } });

test("an imported student is on the register and in an invoice run", async ({
  page,
  loginPage,
  dashboardPage,
  studentsPage,
  attendanceRegisterPage,
  liveApiClient,
}) => {
  test.setTimeout(5 * LIVE_JOB_TIMEOUT_MS + SETUP_MARGIN_MS);
  const jobWait = { timeout: LIVE_JOB_TIMEOUT_MS };
  const session = await todaysSession(liveApiClient);
  const placement = await seedImportPlacement(liveApiClient);
  const upload = buildImportFile(placement);
  const dialog = studentsPage.importDialog;

  await test.step("open the import", async () => {
    await loginPage.goto();
    await loginPage.signIn({
      identifier: env.LIVE_ADMIN_IDENTIFIER,
      password: env.LIVE_ADMIN_PASSWORD,
    });
    await expect(page).toHaveURL("/dashboard");
    // The permission-gated nav renders only after the dashboard's own data loads.
    await expect(dashboardPage.heading).toBeVisible();
    await dashboardPage.navLink("Students").click();
    await studentsPage.importCsvButton.click();
    // Another spec may briefly make its own session the current one.
    await dialog.getByRole("combobox", { name: "Academic session" }).click();
    await page.getByRole("option", { name: new RegExp(session.name) }).click();
  });

  await test.step("the check finds the bad row and saves nobody", async () => {
    await studentsPage.importFileInput.setInputFiles(upload.file);
    await studentsPage.importSubmit.click();
    await expect(dialog.getByText("3 ready to import")).toBeVisible(jobWait);
    await expect(dialog.getByText("1 with problems")).toBeVisible();
    await expect(dialog.getByRole("row").filter({ hasText: "date_of_birth" })).toHaveCount(1);
    expect(await studentsNamed(liveApiClient, upload.familyName)).toEqual([]);
  });

  await test.step("import the three good rows", async () => {
    await expect(studentsPage.importConfirm).toHaveText("Import 3 students");
    await studentsPage.importConfirm.click();
    await expect(dialog.getByText("3 imported")).toBeVisible(jobWait);
    await expect(dialog.getByText("Guardians: 2 added, 0 already known.")).toBeVisible();
  });

  const students = await studentsNamed(liveApiClient, upload.familyName);
  const byName = new Map(students.map((row) => [`${row.first_name} ${row.last_name}`, row]));
  const imported = [...upload.siblings, upload.urduStudent].map((name) => {
    const student = byName.get(name);
    if (!student) throw new Error(`${name} was not imported`);
    return student;
  });

  await test.step("siblings share a guardian, and the typed number is kept", async () => {
    expect(students).toHaveLength(3);
    const [amna, bilal, urdu] = await Promise.all(
      imported.map((student) => guardianIdsOf(liveApiClient, student.id)),
    );
    expect(amna).toHaveLength(1);
    expect(bilal).toEqual(amna);
    expect(urdu).toHaveLength(1);
    expect(urdu).not.toEqual(amna);
    expect(byName.get(upload.urduStudent)?.admission_number).toBe(upload.admissionNumber);
  });

  await test.step("the same file again adds nobody", async () => {
    await studentsPage.importFileInput.setInputFiles(upload.file);
    await studentsPage.importSubmit.click();
    await expect(dialog.getByText("3 skipped")).toBeVisible(jobWait);
    await expect(dialog.getByText("0 ready to import")).toBeVisible();
    await expect(dialog.getByText("1 with problems")).toBeVisible();
    await expect(studentsPage.importConfirm).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // The screen offers no second import, so send it to the API as another client could.
    const jobId = await importStudents(liveApiClient, upload.file, session.id);
    expect(await awaitJobResult(liveApiClient, jobId)).toMatchObject({
      succeeded: 0,
      skipped: 3,
      failed: 1,
    });
    expect(await studentsNamed(liveApiClient, upload.familyName)).toHaveLength(3);
  });

  await test.step("they are on today's register", async () => {
    await dashboardPage.navGroup("Attendance").click();
    await dashboardPage.navLink("Register").click();
    await attendanceRegisterPage.pickRegister(placement.className, placement.sectionName);
    for (const name of [...upload.siblings, upload.urduStudent]) {
      await expect(attendanceRegisterPage.row(name)).toBeVisible();
    }
    await expect(attendanceRegisterPage.students.getByRole("listitem")).toHaveCount(3);
  });

  await test.step("an invoice run bills each of them once", async () => {
    const accountant = await accountantSession();
    const structureId = await activeStructure(accountant, {
      sessionId: session.id,
      classId: placement.classId,
    });
    const jobId = await generate(accountant, {
      fee_structure: structureId,
      period_start: `${today().slice(0, 7)}-01`,
    });
    const result = await awaitJobResult<{ issued: number; skipped: number }>(accountant, jobId);
    expect(result).toMatchObject({ issued: 3, skipped: 0 });
    for (const student of imported) {
      const invoices = await accountant.get<LiveInvoice[]>("/fee-invoices", {
        query: { student: student.id },
      });
      expect(invoices.data).toHaveLength(1);
    }
  });
});
