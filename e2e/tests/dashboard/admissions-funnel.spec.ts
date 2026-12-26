import { expect, test } from "@/fixtures";
import { buildUser, ORG_IDS, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import {
  admissionsFunnelModule,
  buildCampaign,
  buildCampus,
  buildEnquiry,
  buildLead,
  buildSchoolClass,
  emptyFunnelRequests,
  schoolOrganizationModule,
} from "@/mocks";

/**
 * The admissions funnel's dashboard screens — enquiry quick capture with its duplicate flag,
 * the lead queue, a stage update and convert-to-application — against a stubbed API.
 *
 * What this proves is the dashboard's half: the right request goes out and the answer reaches
 * the user. Whether the API really flags a duplicate, refuses a lost lead without a reason or
 * keeps a campus inside the caller's reach is the API's own suite's job (`apps/api/apps/
 * admissions/tests/`); the stub returns whatever it was told to.
 */

const FUNNEL_PERMISSIONS = [
  ...SCHOOL_ADMIN_PERMISSIONS,
  "admissions.enquiry.view",
  "admissions.enquiry.create",
  "admissions.enquiry.update",
  "admissions.lead.view",
  "admissions.lead.create",
  "admissions.lead.update",
  "admissions.lead.convert",
  "admissions.campaign.view",
  "admissions.application.view",
  "admissions.application.create",
  "admissions.application.update",
] as const;

const organization = () =>
  schoolOrganizationModule({
    campuses: [buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" })],
    houses: [],
    classes: [buildSchoolClass({ id: ORG_IDS.grade1, name: "Grade 1" })],
  });

test.describe("admissions funnel", () => {
  test.use({ authUser: buildUser({ permissions: [...FUNNEL_PERMISSIONS] }) });

  test("quick capture sends a walk-in and links to the open enquiry it duplicates", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    enquiriesPage,
  }) => {
    const existing = buildEnquiry({ enquirer_name: "Hina Malik" });
    const received = emptyFunnelRequests();
    mockApi.use(
      organization(),
      admissionsFunnelModule({ enquiries: [existing], duplicateOf: existing.id, received }),
    );
    await enquiriesPage.goto();
    await expect(enquiriesPage.row("Hina Malik")).toBeVisible();

    await enquiriesPage.newEnquiryButton.click();
    await enquiriesPage.captureField("Parent or guardian name").fill("Sara Khan");
    await enquiriesPage.captureField("Phone").fill("0300 1234567");
    await enquiriesPage.saveButton.click();

    await expect(enquiriesPage.captureDialog.getByText("Possible duplicate")).toBeVisible();
    expect(received.enquiryCreates).toEqual([
      { enquirer_name: "Sara Khan", phone: "0300 1234567", source: "walk_in" },
    ]);

    await enquiriesPage.openExistingLink.click();
    await expect(page).toHaveURL(new RegExp(`[?&]enquiry=${existing.id}`));
    await expect(enquiriesPage.detailSheet.getByText("Hina Malik")).toBeVisible();
  });

  test("the lead queue flags an overdue follow-up, and losing a lead takes a reason", async ({
    mockApi,
    signedIn: _signedIn,
    leadsPage,
  }) => {
    // Each date disagrees with its flag: only the server's flag may mark a row overdue.
    const overdue = buildLead({
      student_name: "Hamza Ali",
      next_follow_up_at: "2099-01-10T09:00:00Z",
      is_follow_up_due: true,
    });
    const notDue = buildLead({
      student_name: "Ali Raza",
      next_follow_up_at: "2020-01-10T09:00:00Z",
      is_follow_up_due: false,
    });
    const converted = buildLead({
      student_name: "Sana Malik",
      stage: "converted",
      next_follow_up_at: "2020-01-10T09:00:00Z",
      is_follow_up_due: false,
    });
    const received = emptyFunnelRequests();
    mockApi.use(
      organization(),
      admissionsFunnelModule({ leads: [notDue, overdue, converted], received }),
    );
    await leadsPage.goto();

    await expect(leadsPage.row("Hamza Ali", "Overdue")).toBeVisible();
    await expect(leadsPage.row("Ali Raza")).toBeVisible();
    await expect(leadsPage.row("Ali Raza", "Overdue")).toHaveCount(0);
    await expect(leadsPage.row("Sana Malik", "Converted")).toBeVisible();
    await expect(leadsPage.row("Sana Malik", "Overdue")).toHaveCount(0);
    await expect(leadsPage.stageButton("Sana Malik")).toHaveCount(0);
    await expect(leadsPage.convertButton("Sana Malik")).toHaveCount(0);

    await leadsPage.stageButton("Hamza Ali").click();
    const dialog = leadsPage.stageDialog("Hamza Ali");
    await leadsPage.chooseOption(leadsPage.dialogSelect(dialog, "Stage"), "Lost");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByText("Give a reason for losing this lead.")).toBeVisible();
    expect(received.leadUpdates).toEqual([]);

    await dialog.getByLabel("Reason lost", { exact: true }).fill("Chose another school");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(received.leadUpdates).toEqual([
      expect.objectContaining({ stage: "lost", lost_reason: "Chose another school" }),
    ]);
  });

  test("convert to application starts a draft and opens it", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    leadsPage,
  }) => {
    const lead = buildLead({ student_name: "Ali Raza" });
    const campaign = buildCampaign({ name: "Admissions 2027", campus_id: null });
    const applicationId = uuid();
    const received = emptyFunnelRequests();
    mockApi.use(
      organization(),
      admissionsFunnelModule({ leads: [lead], campaigns: [campaign], applicationId, received }),
    );
    await leadsPage.goto();

    await leadsPage.convertButton("Ali Raza").click();
    const dialog = leadsPage.convertDialog("Ali Raza");
    await leadsPage.chooseOption(leadsPage.dialogSelect(dialog, "Campaign"), "Admissions 2027");
    // A school-wide campaign: the application's campus is picked here.
    await leadsPage.chooseOption(leadsPage.dialogSelect(dialog, "Campus"), "Main Campus");
    await dialog.getByRole("button", { name: "Start application", exact: true }).click();

    await expect(page).toHaveURL(new RegExp(`/admissions/applications/${applicationId}$`));
    expect(received.leadConverts).toEqual([
      { admission_campaign_id: campaign.id, campus_id: ORG_IDS.mainCampus },
    ]);
  });

  test("staff enter an application, complete it and submit it", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    admissionApplicationsPage: applicationsPage,
  }) => {
    const campaign = buildCampaign({
      name: "Admissions 2027",
      campus_id: ORG_IDS.mainCampus,
      form_schema: {
        fields: [
          { key: "previous_school", label: "Previous school", type: "text", required: true },
        ],
      },
    });
    const applicationId = uuid();
    const received = emptyFunnelRequests();
    mockApi.use(
      organization(),
      admissionsFunnelModule({ campaigns: [campaign], applicationId, received }),
    );
    await applicationsPage.goto();

    await applicationsPage.action("New application").click();
    const entry = applicationsPage.dialog("New application");
    await applicationsPage.chooseOption(
      applicationsPage.dialogSelect(entry, "Campaign"),
      "Admissions 2027",
    );
    await applicationsPage.chooseOption(applicationsPage.dialogSelect(entry, "Class"), "Grade 1");
    await entry.getByLabel("Applicant name", { exact: true }).fill("Ali Raza");
    await entry.getByLabel("Date of birth", { exact: true }).fill("2019-04-01");
    await entry.getByLabel("Guardian name", { exact: true }).fill("Sara Raza");
    await entry.getByLabel("Guardian phone", { exact: true }).fill("0300 1234567");
    await entry.getByRole("button", { name: "Save draft", exact: true }).click();

    await expect(page).toHaveURL(new RegExp(`/admissions/applications/${applicationId}$`));
    expect(received.applicationCreates).toEqual([
      {
        admission_campaign_id: campaign.id,
        class_id: ORG_IDS.grade1,
        applicant_name: "Ali Raza",
        applicant_dob: "2019-04-01",
        applicant_gender: "",
        guardian_name: "Sara Raza",
        guardian_phone: "0300 1234567",
        guardian_email: "",
        form_data: {},
      },
    ]);

    await applicationsPage.action("Edit").click();
    const edit = applicationsPage.dialog("Edit application");
    await edit.getByLabel("Previous school", { exact: true }).fill("Little Stars");
    await edit.getByRole("button", { name: "Save", exact: true }).click();
    await expect(edit).toBeHidden();
    expect(received.applicationUpdates).toEqual([
      { form_data: { previous_school: "Little Stars" } },
    ]);

    await applicationsPage.action("Submit application").click();
    await expect(applicationsPage.action("Start review")).toBeVisible();
  });
});
