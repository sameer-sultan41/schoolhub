import type { PermissionKey } from "@schoolhub/types";
import { expect, test } from "@/fixtures";
import { buildRole, buildUser, uuid } from "@/data/factories";
import { isApiCall } from "@/lib/request-matchers";
import {
  buildCertificateDocument,
  buildCertificateStep,
  buildCertificateTemplate,
  buildSchoolClass,
  buildStudent,
  CERTIFICATE_MESSAGES,
  CertificateDocumentsStore,
  type CertificateDocumentsOptions,
  certificateDocumentsModule,
  CertificatesStore,
  certificatesModule,
  jobsModule,
  type MockApi,
  schoolOrganizationModule,
  studentsModule,
} from "@/mocks";

/**
 * Prepared documents against a stubbed API: the list narrows by status, one document is prepared
 * and opens for review, a group's result names the student left out, and a step is reassigned only
 * by someone who didn't prepare the document. Whether the server agrees is the Django suite's job
 * (`apps/certificates_documents/`).
 */

const PERMISSIONS: PermissionKey[] = [
  "certificates.document.view",
  "certificates.document.generate",
  "certificates.document.reassign",
  "certificates.template.view",
];

const PHONE = { width: 390, height: 844 };

const CREATE_PATH = /\/generated-documents$/;
const BULK_PATH = /\/generated-documents:bulk-generate$/;
const REASSIGN_PATH = /\/generated-documents\/[^/]+:reassign$/;

const AYESHA = "Good character for Ayesha Khan";
const HAMZA = "Good character for Hamza Ali";

const office = buildUser({
  id: uuid(),
  full_name: "Sana Malik",
  permissions: PERMISSIONS,
  roles: [buildRole({ slug: "school_admin", name: "School Admin", scope: "all" })],
});

const template = buildCertificateTemplate({
  status: "active",
  merge_fields: [
    {
      key: "student.full_name",
      label: "Student name",
      source: "record",
      required: true,
      requester_may_fill: false,
    },
    {
      key: "manual.conduct",
      label: "Conduct",
      source: "manual",
      required: true,
      requester_may_fill: false,
    },
  ],
});
const ayesha = buildStudent({ id: uuid() });
const hamza = buildStudent({ id: uuid(), first_name: "Hamza", last_name: "Ali" });

/** A fresh server per test. */
function stubDocuments(mockApi: MockApi, options: Partial<CertificateDocumentsOptions> = {}) {
  const students = [ayesha, hamza];
  const store = new CertificateDocumentsStore({
    user: office,
    templates: [template],
    students,
    ...options,
  });
  mockApi.use(certificateDocumentsModule(store));
  mockApi.use(certificatesModule(new CertificatesStore({ templates: [template] })));
  mockApi.use(studentsModule({ students }));
  return store;
}

test.use({ authUser: office });

test("narrows the list by status", async ({
  page,
  mockApi,
  certificateDocumentsPage,
  signedIn: _signedIn,
}) => {
  stubDocuments(mockApi, {
    documents: [
      buildCertificateDocument(),
      buildCertificateDocument({ subject_name: "Hamza Ali", status: "approved" }),
    ],
  });

  await certificateDocumentsPage.goto();
  await expect(certificateDocumentsPage.open(AYESHA)).toBeVisible();
  await expect(certificateDocumentsPage.open(HAMZA)).toBeVisible();

  await certificateDocumentsPage.status("Approved").click();
  await expect(certificateDocumentsPage.open(AYESHA)).toBeHidden();
  await expect(certificateDocumentsPage.open(HAMZA)).toBeVisible();
  await expect(page).toHaveURL(/status=approved/);
});

test("prepares one document and opens it to be submitted", async ({
  page,
  mockApi,
  certificateDocumentsPage,
  signedIn: _signedIn,
}) => {
  stubDocuments(mockApi);
  await certificateDocumentsPage.goto();

  await certificateDocumentsPage.prepare.click();
  const dialog = certificateDocumentsPage.dialog("Prepare a document");
  await certificateDocumentsPage.pick("Template", "Good character");
  await certificateDocumentsPage.chooseStudent("Ayesha Khan");
  await dialog.getByRole("textbox", { name: /^Conduct/ }).fill("Excellent");
  const created = page.waitForRequest((request) => isApiCall(request, "POST", CREATE_PATH));
  await certificateDocumentsPage.submit(dialog, "Save draft").click();

  expect((await created).postDataJSON()).toMatchObject({
    document_template_id: template.id,
    student_id: ayesha.id,
    manual: { "manual.conduct": "Excellent" },
  });
  const sheet = certificateDocumentsPage.dialog("Good character");
  await expect(sheet.getByText("Excellent")).toBeVisible();
  await expect(certificateDocumentsPage.submit(sheet, "Submit for approval")).toBeVisible();
});

test("prepares a class and names the student left out, with the reason", async ({
  page,
  mockApi,
  certificateDocumentsPage,
  signedIn: _signedIn,
}) => {
  const jobId = uuid();
  const grade = buildSchoolClass();
  const reason = "Father's name has no value.";
  stubDocuments(mockApi, { bulkJobId: jobId });
  mockApi.use(schoolOrganizationModule({ classes: [grade] }));
  mockApi.use(
    jobsModule({
      jobs: {
        [jobId]: [
          {
            status: "succeeded",
            progress: 100,
            result: {
              total: 2,
              generated: 1,
              failed: 1,
              failures: [{ subject_id: hamza.id, code: "domain_rule_violation", message: reason }],
            },
          },
        ],
      },
    }),
  );
  await certificateDocumentsPage.goto();

  await certificateDocumentsPage.prepareGroup.click();
  const dialog = certificateDocumentsPage.dialog("Prepare for a group");
  await certificateDocumentsPage.pick("Template", "Good character");
  await certificateDocumentsPage.pick("Prepare for", "A whole class");
  await certificateDocumentsPage.pick("Class", grade.name);
  await dialog.getByRole("textbox", { name: /^Conduct/ }).fill("Excellent");
  const started = page.waitForRequest((request) => isApiCall(request, "POST", BULK_PATH));
  await certificateDocumentsPage.submit(dialog, "Prepare drafts").click();

  expect((await started).postDataJSON()).toMatchObject({ class_id: grade.id });
  await expect(dialog.getByText("1 draft prepared.")).toBeVisible();
  const leftOut = dialog.getByRole("list", { name: "People left out" }).getByRole("listitem");
  await expect(leftOut).toHaveCount(1);
  await expect(leftOut).toContainText("Hamza Ali");
  await expect(leftOut).toContainText(reason);
});

test("reassigns a step, but not one of a document the viewer prepared", async ({
  page,
  mockApi,
  certificateDocumentsPage,
  signedIn: _signedIn,
}) => {
  const omar = { id: uuid(), name: "Omar Farooq" };
  const own = buildCertificateDocument({
    status: "pending_approval",
    approvals: [buildCertificateStep()],
    preparer_ids: [office.id],
  });
  const other = buildCertificateDocument({
    status: "pending_approval",
    approvals: [buildCertificateStep()],
    subject_name: "Hamza Ali",
    preparer_ids: [uuid()],
  });
  const store = stubDocuments(mockApi, { documents: [own, other], eligibleApprovers: [omar] });
  await certificateDocumentsPage.goto();

  await certificateDocumentsPage.act(AYESHA, "Reassign step");
  const dialog = certificateDocumentsPage.dialog("Reassign this step");
  await expect(dialog.getByText(CERTIFICATE_MESSAGES.preparerChooses)).toBeVisible();
  await certificateDocumentsPage.pick("New approver", omar.name);
  await certificateDocumentsPage.submit(dialog, "Reassign").click();
  await expect(
    dialog.getByRole("combobox", { name: "New approver", exact: true }),
  ).toHaveAccessibleDescription(CERTIFICATE_MESSAGES.preparerChooses);
  await certificateDocumentsPage.submit(dialog, "Cancel").click();
  await expect(dialog).toBeHidden();

  await certificateDocumentsPage.act(HAMZA, "Reassign step");
  await certificateDocumentsPage.pick("New approver", omar.name);
  await expect(dialog.getByText(CERTIFICATE_MESSAGES.preparerChooses)).toBeHidden();
  await dialog.getByRole("textbox", { name: "Reason (optional)" }).fill("On leave");
  const sent = page.waitForRequest((request) => isApiCall(request, "POST", REASSIGN_PATH));
  await certificateDocumentsPage.submit(dialog, "Reassign").click();

  expect((await sent).postDataJSON()).toEqual({
    level: 1,
    assignee_user_id: omar.id,
    reason: "On leave",
  });
  await expect(page.getByText("Step reassigned.")).toBeVisible();
  expect(store.currentStep(other)?.assignee_user_id).toBe(omar.id);
  expect(store.currentStep(own)?.assignee_user_id).toBeNull();
});

test.describe("phone-width layout", () => {
  test.use({ viewport: PHONE });

  test("fits a 390px screen: the list, a document and the preparation never scroll sideways", async ({
    page,
    mockApi,
    certificateDocumentsPage,
    signedIn: _signedIn,
  }) => {
    stubDocuments(mockApi, { documents: [buildCertificateDocument()] });
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );

    await certificateDocumentsPage.goto();
    await expect(certificateDocumentsPage.open(AYESHA)).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);

    await certificateDocumentsPage.open(AYESHA).click();
    const sheet = certificateDocumentsPage.dialog("Good character");
    await expect(certificateDocumentsPage.submit(sheet, "Cancel document")).toBeInViewport();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    await certificateDocumentsPage.prepare.click();
    const dialog = certificateDocumentsPage.dialog("Prepare a document");
    await expect(certificateDocumentsPage.submit(dialog, "Save draft")).toBeInViewport();
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
});
