import { expect } from "@/fixtures";
import { LIVE_JOB_TIMEOUT_MS } from "@/lib/live-jobs";
import { shot } from "./capture";
import type { SignedInPerson } from "./people";
import { phone, type PilotClass, type PilotPerson, type PilotSchool } from "./school";

/** The owner's half of the pilot journey: everything a school needs before anyone else signs in. */

/** What a role covers, in the words of the staff screen's "Covers" list. */
const WHOLE_SCHOOL = "Whole school";
const ASSIGNED = "Assigned classes and people";

interface StaffSetup {
  person: PilotPerson;
  type: "Teaching" | "Non-teaching";
  covers: typeof WHOLE_SCHOOL | typeof ASSIGNED;
  /** The invitation carries the first; the rest are added on the staff record. */
  roles: readonly [string, ...string[]];
}

function staffOf(school: PilotSchool): StaffSetup[] {
  return [
    {
      person: school.teacher,
      type: "Teaching",
      covers: ASSIGNED,
      roles: ["Class Teacher", "Teacher"],
    },
    {
      person: school.examOfficer,
      type: "Non-teaching",
      covers: WHOLE_SCHOOL,
      // The second holds the approve right, so the refusal proves the two-person rule and not a
      // missing key.
      roles: ["Exam Staff", "Vice Principal"],
    },
    {
      person: school.principal,
      type: "Non-teaching",
      covers: WHOLE_SCHOOL,
      roles: ["Principal"],
    },
    {
      person: school.accountant,
      type: "Non-teaching",
      covers: WHOLE_SCHOOL,
      roles: ["Accountant"],
    },
  ];
}

async function expectStepDone({ screens }: SignedInPerson, title: string): Promise<void> {
  await expect(screens.setupWizard.step(title)).toContainText("Done");
}

/** Profile, campus, session with its term, classes with sections, subject. */
export async function setUpStructure(owner: SignedInPerson, school: PilotSchool): Promise<void> {
  const { page, screens } = owner;
  const { setupWizard: wizard, school: setup } = screens;

  await wizard.link("Continue setup").click();
  await wizard.button("Confirm profile").click();
  await expectStepDone(owner, "School profile");
  await shot(page, "owner-03-profile");
  await wizard.button("Next step").click();

  await setup.addButton("Add campus").click();
  await setup.field("Name").fill(school.campus.name);
  await setup.field("Code").fill(school.campus.code);
  await shot(page, "owner-04-campus");
  await setup.saveButton.click();
  await expect(setup.formDialog).toBeHidden();
  await expectStepDone(owner, "Campuses");
  await wizard.button("Next step").click();

  await setup.addButton("Add session").click();
  await setup.field("Name").fill(school.session.name);
  await setup.field("Start date").fill(school.session.start);
  await setup.field("End date").fill(school.session.end);
  await shot(page, "owner-05-session");
  await setup.saveButton.click();
  await expect(setup.formDialog).toBeHidden();
  await setup.button(`Show terms for ${school.session.name}`).click();
  await setup.addButton("Add term").click();
  await setup.field("Name").fill(school.session.term);
  await setup.field("Start date").fill(school.session.start);
  await setup.field("End date").fill(school.session.end);
  await shot(page, "owner-06-term");
  await setup.saveButton.click();
  await expect(setup.formDialog).toBeHidden();
  await expectStepDone(owner, "Session and terms");
  await wizard.button("Next step").click();

  await addClass(owner, school, school.classes.own);
  await shot(page, "owner-07-classes");
  // One open row at a time: each has its own "Add section".
  await setup.button(`Hide sections for ${school.classes.own.name}`).click();
  await addClass(owner, school, school.classes.other);
  await expectStepDone(owner, "Classes and sections");
  await wizard.button("Next step").click();

  await setup.addButton("Add subject").click();
  await setup.field("Name").fill(school.subject.name);
  await setup.field("Code").fill(school.subject.code);
  await shot(page, "owner-08-subject");
  await setup.saveButton.click();
  await expect(setup.formDialog).toBeHidden();
  await expectStepDone(owner, "Subjects");
}

async function addClass(
  { screens }: SignedInPerson,
  school: PilotSchool,
  schoolClass: PilotClass,
): Promise<void> {
  const setup = screens.school;
  await setup.addButton("Add class").click();
  await setup.field("Name").fill(schoolClass.name);
  await setup.field("Level").fill(schoolClass.level);
  await setup.saveButton.click();
  await expect(setup.formDialog).toBeHidden();

  await setup.button(`Show sections for ${schoolClass.name}`).click();
  await setup.addButton("Add section").click();
  await setup.field("Name").fill(schoolClass.section);
  await setup.formSelect("Campus").click();
  await setup.option(school.campus.name).click();
  await setup.field("Capacity").fill("30");
  await setup.saveButton.click();
  await expect(setup.formDialog).toBeHidden();
}

/** A monthly fee for every class, active, so an invoice run can bill it. */
export async function setUpFees(owner: SignedInPerson, school: PilotSchool): Promise<void> {
  const { page, screens } = owner;
  const { setupWizard: wizard, fees } = screens;

  await wizard.step("Fee heads").click();
  await wizard.link("Open fee heads").click();
  await fees.createHeadButton.click();
  const head = fees.dialog("New fee head");
  await head.getByLabel("Code", { exact: true }).fill(school.feeHead.code);
  await head.getByLabel("Name", { exact: true }).fill(school.feeHead.name);
  await head.getByRole("combobox", { name: "Income account" }).click();
  await fees.option("4000 Fee income").click();
  await shot(page, "owner-09-fee-head");
  await head.getByRole("button", { name: "Save", exact: true }).click();
  await expect(head).toHaveCount(0);
  await page.goBack();
  await expectStepDone(owner, "Fee heads");

  await wizard.step("Fee structures").click();
  await wizard.link("Open fee structures").click();
  await fees.createStructureButton.click();
  const structure = fees.dialog("New fee structure");
  await structure.getByLabel("Name", { exact: true }).fill(school.feeStructure);
  await structure.getByRole("combobox", { name: "Session" }).click();
  await fees.option(school.session.name).click();
  await structure.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/fees\/structures\/[0-9a-f-]{36}$/);
  await fees.addScheduleButton.click();
  const schedule = fees.dialog("Add a fee schedule");
  await schedule.getByRole("combobox", { name: "Fee head" }).click();
  await fees.option(`${school.feeHead.code} ${school.feeHead.name}`).click();
  await schedule.getByLabel("Amount", { exact: true }).fill(String(school.monthlyFee));
  await schedule.getByRole("combobox", { name: "Frequency" }).click();
  await fees.option("Monthly").click();
  // The latest due day every month has.
  await schedule.getByLabel("Due day of the month").fill("28");
  await shot(page, "owner-10-fee-schedule");
  await schedule.getByRole("button", { name: "Save", exact: true }).click();
  await expect(schedule).toHaveCount(0);
  await fees.headerAction("Activate").click();
  await fees.confirmDialog.getByRole("button", { name: "Activate", exact: true }).click();
  await expect(fees.headerAction("Archive")).toBeVisible();
}

/** The working week, which the setup steps leave out, and each class's curriculum. */
export async function setUpTeaching(owner: SignedInPerson, school: PilotSchool): Promise<void> {
  const { page, screens } = owner;
  const { curriculum, dashboard, school: setup } = screens;

  // Monday to Friday by default. Saturday is a school day here, and Sunday only when the test
  // runs on one, since neither a register nor a sitting may fall on a closed day.
  await dashboard.openInGroup("School", "Calendar");
  await setup.weekday("Saturday").click();
  if (new Date(school.today).getUTCDay() === 0) await setup.weekday("Sunday").click();
  await setup.button("Save working week").click();
  await expect(page.getByText("Working week saved.")).toBeVisible();
  await shot(page, "owner-11-working-week");

  // Before go-live no session is current, so this screen asks for one.
  await dashboard.openInGroup("Academics", "Curriculum");
  await curriculum.chooseOption(curriculum.sessionPicker, school.session.name);
  for (const schoolClass of Object.values(school.classes)) {
    await curriculum.addSubjectButton.click();
    await curriculum.chooseOption(curriculum.formSelect("Class"), schoolClass.name);
    await curriculum.chooseOption(curriculum.formSelect("Subject"), school.subject.name);
    await curriculum.weeklyPeriodsInput.fill("5");
    await curriculum.saveButton.click();
    await expect(curriculum.formDialog).toBeHidden();
    await expect(curriculum.row(schoolClass.name)).toContainText(school.subject.name);
  }
  await shot(page, "owner-12-curriculum");
}

/** Adds each member of staff, invites them with a role, and gives the second role where needed. */
export async function inviteStaff(owner: SignedInPerson, school: PilotSchool): Promise<void> {
  const { page, screens } = owner;
  const { dashboard, staff } = screens;

  await dashboard.nav.getByRole("link", { name: "Staff", exact: true }).click();
  for (const [index, { person, type, covers, roles }] of staffOf(school).entries()) {
    const first = index === 0;
    await staff.addMemberButton.click();
    await staff.fillRequiredFields({
      firstName: person.firstName,
      lastName: person.lastName,
      staffType: type,
      campus: school.campus.name,
      joiningDate: school.session.start,
      phone: phone(index + 4),
    });
    await staff.field("Email").fill(person.email);
    if (first) await shot(page, "owner-13-add-staff");
    await staff.addSubmit.click();
    await expect(staff.formDialog).toBeHidden();

    await staff.row(person.name).click();
    await staff.sendInvitation(person.name).click();
    const [invitedAs, ...added] = roles;
    const invite = staff.inviteDialog(person.name);
    await staff.pickIn(invite, "Role", invitedAs);
    await staff.pickIn(invite, "Covers", covers);
    if (first) await shot(page, "owner-14-invite-staff");
    await invite.getByRole("button", { name: "Send invitation", exact: true }).click();
    await expect(page.getByText(`Invitation sent to ${person.name}.`)).toBeVisible();

    for (const role of added) {
      await staff.rolesOf(person.name).getByRole("button", { name: "Add role" }).click();
      const give = staff.giveRoleDialog(person.name);
      await staff.pickIn(give, "Role", role);
      await staff.pickIn(give, "Covers", covers);
      if (first) await shot(page, "owner-15-second-role");
      await give.getByRole("button", { name: "Save", exact: true }).click();
      await expect(give).toBeHidden();
    }
    for (const role of roles) {
      await expect(staff.rolesOf(person.name)).toContainText(role);
    }
    await page.keyboard.press("Escape");
    await expect(staff.detailSheet(person.name)).toBeHidden();
  }
}

/** The teacher's class and subject: what "assigned classes" resolves to. */
export async function assignTeacher(owner: SignedInPerson, school: PilotSchool): Promise<void> {
  const { page, screens } = owner;
  const { allocations, dashboard, school: setup } = screens;
  const { own } = school.classes;

  await dashboard.openInGroup("School", "Classes & sections");
  await setup.button(`Show sections for ${own.name}`).click();
  await setup.rowAction(own.section, "Edit").click();
  await setup.formSelect("Class teacher").click();
  await setup.option(school.teacher.name).click();
  await shot(page, "owner-16-class-teacher");
  await setup.saveButton.click();
  await expect(setup.formDialog).toBeHidden();

  await dashboard.openInGroup("Academics", "Teacher allocation");
  await allocations.chooseOption(allocations.sessionPicker, school.session.name);
  await allocations.allocateButton.click();
  await allocations.chooseOption(allocations.formSelect("Class"), own.name);
  await allocations.chooseOption(allocations.formSelect("Section"), own.section);
  await allocations.chooseOption(allocations.formSelect("Subject"), school.subject.name);
  await allocations.chooseOption(allocations.formSelect("Teacher"), school.teacher.name);
  await shot(page, "owner-17-allocate-teacher");
  await allocations.saveButton.click();
  await expect(allocations.formDialog).toBeHidden();
  await expect(allocations.row(school.teacher.name, school.subject.name)).toBeVisible();
}

/** Imports the three students with their guardians and classes, then goes live. */
export async function importAndGoLive(owner: SignedInPerson, school: PilotSchool): Promise<void> {
  const { page, screens } = owner;
  const { dashboard, school: setup, setupWizard: wizard, students } = screens;

  await dashboard.nav.getByRole("link", { name: "Dashboard", exact: true }).click();
  await wizard.link("Continue setup").click();
  await wizard.step("Students").click();
  await wizard.link("Import students").click();
  await students.importFileInput.setInputFiles(school.importFile);
  await students.importSubmit.click();
  await expect(students.importConfirm).toHaveText("Import 3 students", {
    timeout: LIVE_JOB_TIMEOUT_MS,
  });
  await shot(page, "owner-18-import-check");
  await students.importConfirm.click();
  await expect(students.importDialog.getByText("3 imported")).toBeVisible({
    timeout: LIVE_JOB_TIMEOUT_MS,
  });
  await shot(page, "owner-19-imported");
  await page.keyboard.press("Escape");
  await expect(students.importDialog).toBeHidden();
  await page.goBack();
  await expectStepDone(owner, "Students");
  await expectStepDone(owner, "Parents and guardians");

  await wizard.step("Go live").click();
  await wizard.button(`Activate ${school.session.name}`).click();
  await shot(page, "owner-20-go-live");
  await setup.alertButton("Activate session").click();
  // No step is left to do or skip, so the wizard closes itself.
  await expect(page.getByText("Your school is set up", { exact: true })).toBeVisible();
}
