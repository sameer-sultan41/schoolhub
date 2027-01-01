import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { invitationLink } from "@/lib/live-mail";
import { LIVE_JOB_TIMEOUT_MS } from "@/lib/live-jobs";
import { totpCode, untilNextStep } from "@/lib/live-platform";
import { shot } from "@/lib/pilot-journey/capture";
import { apiAs } from "@/lib/pilot-journey/people";
import { expectPdf, money, monthName, schoolMonth } from "@/lib/pilot-journey/read-back";
import {
  otherSection,
  pathsOf,
  recordsOf,
  refusal,
  refusedFields,
  studentIdOf,
  studentsListedFor,
} from "@/lib/pilot-journey/refusals";
import {
  assignTeacher,
  importAndGoLive,
  inviteStaff,
  setUpFees,
  setUpStructure,
  setUpTeaching,
} from "@/lib/pilot-journey/set-up-school";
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
/** The import's check and its run, the results job and the invoice run. */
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

  const owner =
    await test.step("the owner accepts the emailed invitation and signs in", async () => {
      const joined = await joinSchool(school, school.owner, {
        onInvitation: (invited) => shot(invited, "owner-01-accept-invitation"),
        link: await invitationLink(school.owner.email),
      });
      await expect(joined.page).toHaveURL("/dashboard");
      await expect(joined.screens.setupWizard.card).toBeVisible();
      await shot(joined.page, "owner-02-home");
      return joined;
    });

  await test.step("the owner sets up the school", async () => {
    await setUpStructure(owner, school);
    await setUpFees(owner, school);
    await setUpTeaching(owner, school);
  });
  await test.step("the owner invites the staff and gives the teacher a class", async () => {
    await inviteStaff(owner, school);
    await assignTeacher(owner, school);
  });
  await test.step("the owner imports the students and goes live", async () => {
    await importAndGoLive(owner, school);
  });

  const { child, classmate, elsewhere } = school.students;
  const { own, other } = school.classes;
  const ownSection = `${own.name} – ${own.section}`;

  const teacher = await test.step("the teacher joins and marks today's register", async () => {
    const joined = await joinSchool(school, school.teacher, {
      onInvitation: (invited) => shot(invited, "teacher-01-accept-invitation"),
      link: await invitationLink(school.teacher.email),
    });
    const { dashboard, register } = joined.screens;
    await dashboard.openInGroup("Attendance", "Register");
    // The screen offers the date it opens on, which is another one if midnight UTC has passed.
    await register.date.fill(school.today);
    await expect(register.openRegister(`${own.name} · ${own.section}`)).toBeVisible();
    await expect(register.openRegister(`${other.name} · ${other.section}`)).toHaveCount(0);
    await shot(joined.page, "teacher-02-my-registers");

    await register.openRegister(`${own.name} · ${own.section}`).click();
    await register.markAllPresent.click();
    await register.status(child.name, "Absent").click();
    await shot(joined.page, "teacher-03-mark-absent");
    await register.submit.click();
    // Not its alert count: that counts the absent student although no guardian can be told yet.
    await expect(joined.page.getByText(/^Register saved: 2 marked, 0 updated, /)).toBeVisible();
    return joined;
  });

  await test.step("the teacher can't open or mark another class", async () => {
    const ownerApi = await apiAs(owner.page);
    const { sectionId, sessionId } = await otherSection(ownerApi, school);
    const studentId = await studentIdOf(ownerApi, elsewhere);
    // It opens for the owner, so a 404 for the teacher is a refusal.
    await ownerApi.get("/student-attendance/register", {
      query: { section_id: sectionId, date: school.today },
    });

    const answer = teacher.page.waitForResponse((response) =>
      response.url().includes("/student-attendance/register?"),
    );
    await teacher.page.goto(`/attendance/register?section=${sectionId}`);
    expect((await answer).status()).toBe(404);

    const marked = await refusal(
      (await apiAs(teacher.page)).post("/student-attendance:bulk-mark", {
        section_id: sectionId,
        academic_session_id: sessionId,
        attendance_date: school.today,
        entries: [{ student_id: studentId, status: "present" }],
      }),
    );
    expect(marked.status).toBe(422);
    expect(refusedFields(marked)).toEqual(["section_id"]);
    const written = await ownerApi.get<unknown[]>("/student-attendance", {
      query: { student_id: studentId },
    });
    expect(written.data).toEqual([]);
  });

  const officer = await test.step("the exam officer joins and schedules an exam", async () => {
    const joined = await joinSchool(school, school.examOfficer, {
      link: await invitationLink(school.examOfficer.email),
    });
    const { dashboard, exam, exams, schedule } = joined.screens;
    await dashboard.openInGroup("Examinations", "Exams");
    await exams.createButton.click();
    await expect(exams.formSelect("Academic session")).toContainText(school.session.name);
    await exams.field("Name").fill(school.exam);
    await exams.field("Starts on").fill(school.today);
    await exams.field("Ends on").fill(school.today);
    await shot(joined.page, "exam-office-01-new-exam");
    await exams.saveButton.click();
    await exams.examLink(school.exam).click();

    await exam.addSubjectButton.click();
    await exam.subjectSelect("Class").click();
    await exam.option(own.name).click();
    await exam.subjectSelect("Subject").click();
    await exam.option(school.subject.name).click();
    await exam.subjectField("Maximum marks").fill("100");
    await exam.subjectField("Pass marks").fill("40");
    await shot(joined.page, "exam-office-02-add-subject");
    await exam.saveSubjectButton.click();
    await expect(exam.subjectDialog).toBeHidden();

    await exam.tab("Schedule").click();
    await schedule.addSittingButton.click();
    await schedule.pickSitting("Paper", `${school.subject.name} (${own.name})`);
    await schedule.pickSitting("Section", own.section);
    await schedule.sittingField("Date").fill(school.today);
    await schedule.sittingField("Starts").fill("09:00");
    await schedule.sittingField("Ends").fill("11:00");
    await shot(joined.page, "exam-office-03-add-sitting");
    await schedule.saveSittingButton.click();
    await expect(schedule.sittingDialog).toBeHidden();
    await expect(schedule.noConflicts).toBeVisible();
    await schedule.publishButton.click();
    await schedule.confirmPublish.click();
    await expect(joined.page.getByText("Schedule published.")).toBeVisible();
    await shot(joined.page, "exam-office-04-schedule-published");
    return joined;
  });
  const examId = new URL(officer.page.url()).pathname.split("/").pop() ?? "";

  await test.step("the teacher enters the marks", async () => {
    const { dashboard, exam, exams, marks } = teacher.screens;
    await dashboard.openInGroup("Examinations", "Exams");
    await exams.examLink(school.exam).click();
    await exam.tab("Marks").click();
    await shot(teacher.page, "teacher-04-marks-list");
    await marks.enterButton(school.subject.name, ownSection).click();
    await marks.theoryInput(child.name).fill("80");
    await marks.theoryInput(classmate.name).fill("65");
    await shot(teacher.page, "teacher-05-enter-marks");
    await marks.submitButton.click();
    await expect(teacher.page.getByText("Marks submitted: 2 entered, 0 updated.")).toBeVisible();
  });

  await test.step("the exam officer processes the results and can't approve them", async () => {
    const { exam, marks, results } = officer.screens;
    await exam.tab("Marks").click();
    await marks.lockButton(school.subject.name, ownSection, own.name).click();
    await expect(marks.unlockButton(school.subject.name, ownSection, own.name)).toBeVisible();
    await shot(officer.page, "exam-office-05-marks-locked");

    await exam.tab("Results").click();
    await results.processButton.click();
    await expect(results.row(child.name)).toContainText("Awaiting approval", {
      timeout: LIVE_JOB_TIMEOUT_MS,
    });
    await expect(results.ownRunNote).toBeVisible();
    await expect(results.approveButton).toBeDisabled();
    await shot(officer.page, "exam-office-06-own-run");

    const approval = await refusal(
      (await apiAs(officer.page)).post(`/exams/${examId}:approve-results`),
    );
    // Not a 403: the officer holds the approve right, and is refused as the processor.
    expect(approval.status).toBe(422);
    expect(refusedFields(approval)).toEqual(["approved_by"]);
  });

  await test.step("the principal joins, approves and publishes", async () => {
    const principal = await joinSchool(school, school.principal, {
      link: await invitationLink(school.principal.email),
    });
    const { dashboard, exam, exams, results } = principal.screens;
    await dashboard.openInGroup("Examinations", "Exams");
    await exams.examLink(school.exam).click();
    await exam.tab("Results").click();
    await expect(results.approveButton).toBeEnabled();
    await shot(principal.page, "exam-office-07-approve");
    await results.approveButton.click();
    await results.confirm("Approve results").click();
    await expect(principal.page.getByText("2 results approved.")).toBeVisible();
    await results.publishButton.click();
    await results.confirm("Publish results").click();
    await expect(principal.page.getByText("2 results published; none withheld.")).toBeVisible();
    await shot(principal.page, "exam-office-08-published");
  });

  const paid = 500;
  const balance = money(school.monthlyFee - paid);
  const { invoiceNo, receiptNo } =
    await test.step("the accountant bills the month and takes a payment", async () => {
      const accountant = await joinSchool(school, school.accountant, {
        onInvitation: (invited) => shot(invited, "accountant-01-accept-invitation"),
        link: await invitationLink(school.accountant.email),
      });
      const { page: desk } = accountant;
      const { dashboard, feeCounter, feeInvoices } = accountant.screens;
      await dashboard.openInGroup("Fees & Finance", "Invoices");
      await feeInvoices.generateButton.click();
      await feeInvoices.structureSelect.click();
      await feeInvoices.option(school.feeStructure).click();
      await feeInvoices.monthInput.fill(school.today.slice(0, 7));
      await shot(desk, "accountant-02-generate-invoices");
      await feeInvoices.submitGenerate.click();
      await expect(feeInvoices.generateDialog.getByText("3 invoices created")).toBeVisible({
        timeout: LIVE_JOB_TIMEOUT_MS,
      });
      await feeInvoices.closeGenerateButton.click();
      const billed = feeInvoices.row(child.name);
      await expect(billed).toContainText(money(school.monthlyFee));
      await shot(desk, "accountant-03-invoices");
      const number = (await billed.getByRole("link").first().innerText()).trim();

      await dashboard.openInGroup("Fees & Finance", "Counter");
      await feeCounter.pickStudent(child.name, child.name);
      await feeCounter.recordButton(number).click();
      const payment = feeCounter.dialog(number);
      await feeCounter.amount(payment).fill(String(paid));
      await shot(desk, "accountant-04-record-payment");
      await feeCounter.submit(payment).click();
      const recorded = payment.getByText(/Payment of .* recorded\. Receipt RCP-/);
      await expect(recorded).toBeVisible();
      await shot(desk, "accountant-05-receipt");
      const receipt = /RCP-[\w-]+/.exec(await recorded.innerText())?.[0] ?? "";

      const download = desk.waitForEvent("download");
      await feeCounter.printButton(payment, "PDF").click();
      await expectPdf(await download);
      await payment.getByRole("button", { name: "Done", exact: true }).click();
      await expect(feeCounter.row(number)).toContainText(balance);
      return { invoiceNo: number, receiptNo: receipt };
    });

  await test.step("the owner invites the parent", async () => {
    const { dashboard, student, students } = owner.screens;
    await dashboard.nav.getByRole("link", { name: "Students", exact: true }).click();
    await students.openStudent(child.name);
    await student.openTab("Guardians");
    await shot(owner.page, "owner-21-invite-parent");
    await student.inviteGuardian(school.parent.name).click();
    await expect(owner.page.getByText(`Invitation sent to ${school.parent.name}.`)).toBeVisible();
  });

  const parent = await test.step("the parent joins and sees their child's records", async () => {
    const joined = await joinSchool(school, school.parent, {
      viewport: "phone",
      onInvitation: (invited) => shot(invited, "parent-01-accept-invitation"),
      link: await invitationLink(school.parent.email),
    });
    const { page: phone } = joined;
    const { portal, portalChild } = joined.screens;
    await expect(portal.childCard(child.name)).toBeVisible();
    await expect(portal.switcher).toHaveCount(0);
    await expect(phone.getByText(classmate.name)).toHaveCount(0);
    await shot(phone, "parent-02-home");

    await portal.tab("Attendance").click();
    // The register is dated in UTC and this page opens on the school's month.
    if (schoolMonth(school.timezone) !== school.today.slice(0, 7)) {
      await portalChild.previousMonth.click();
    }
    const days = portalChild.dayTable(monthName(school.today)).getByRole("row");
    await expect(days.filter({ hasText: "Absent" })).toHaveCount(1);
    await shot(phone, "parent-03-attendance");

    await portal.tab("Results").click();
    await expect(portalChild.result(school.exam)).toContainText("80");
    await shot(phone, "parent-04-results");

    await portal.tab("Fees").click();
    await expect(portalChild.invoiceRow(invoiceNo)).toContainText(balance);
    await shot(phone, "parent-05-fees");
    await portalChild.invoice(invoiceNo).click();
    await expect(portalChild.receiptButton(receiptNo)).toBeVisible();
    await shot(phone, "parent-06-invoice");
    const download = phone.waitForEvent("download");
    await portalChild.receiptButton(receiptNo).click();
    await expectPdf(await download);
    return joined;
  });

  await test.step("the parent can't reach another student through the API", async () => {
    const ownerApi = await apiAs(owner.page);
    const childId = await studentIdOf(ownerApi, child);
    const paths = pathsOf(await recordsOf(ownerApi, classmate, examId));
    // The owner reads each one, so the parent's 404s below are refusals and not missing pages.
    for (const path of paths) await ownerApi.get(path);

    const parentApi = await apiAs(parent.page);
    expect(await studentsListedFor(parentApi)).toEqual({
      students: [childId],
      attendance: [childId],
      results: [childId],
      invoices: [childId],
    });
    for (const path of paths) {
      expect((await refusal(parentApi.get(path))).status, path).toBe(404);
    }
  });
});
