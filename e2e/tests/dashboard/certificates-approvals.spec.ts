import type { PermissionKey } from "@schoolhub/types";
import { expect, test } from "@/fixtures";
import { buildRole, buildUser, uuid } from "@/data/factories";
import { isApiCall } from "@/lib/request-matchers";
import {
  buildCertificateDocument,
  buildCertificateStep,
  CERTIFICATE_MESSAGES,
  CertificateDocumentsStore,
  certificateDocumentsModule,
  type MockApi,
} from "@/mocks";

/**
 * The approval queue against a stubbed API. The approver holds the approve key alone, and a call to
 * any route the stub doesn't serve (templates, students, staff) fails the test. Whether the server
 * agrees is the Django suite's job (`apps/certificates_documents/approvals/tests/`).
 */

const APPROVE: PermissionKey = "certificates.certificate.approve";

const PHONE = { width: 390, height: 844 };

const APPROVE_PATH = /\/generated-documents\/[^/]+:approve$/;
const REJECT_PATH = /\/generated-documents\/[^/]+:reject$/;
const PREVIEW_PATH = /\/certificate-approvals\/[^/]+:preview$/;
const DOCUMENT_READ = /\/generated-documents/;

const AYESHA = "Good character for Ayesha Khan";
const HAMZA = "Good character for Hamza Ali";

const approver = buildUser({
  id: uuid(),
  full_name: "Farah Javed",
  permissions: [APPROVE],
  roles: [buildRole({ slug: "teacher", name: "Teacher", scope: "assigned" })],
});
/** Also reads every document, so a refusal reaches them in the server's words. */
const principal = buildUser({
  id: uuid(),
  full_name: "Omar Farooq",
  permissions: [APPROVE, "certificates.document.view"],
  roles: [buildRole({ slug: "principal", name: "Principal", scope: "all" })],
});

/** Two waiting documents: Ayesha's has a second step after this one, Hamza's does not. */
function stubQueue(mockApi: MockApi, user = approver) {
  const ayesha = buildCertificateDocument({
    status: "pending_approval",
    approvals: [buildCertificateStep(), buildCertificateStep({ level: 2 })],
  });
  const hamza = buildCertificateDocument({
    subject_name: "Hamza Ali",
    status: "pending_approval",
    approvals: [buildCertificateStep()],
    created_at: "2026-12-11T08:00:00Z",
  });
  const store = new CertificateDocumentsStore({ user, documents: [ayesha, hamza] });
  mockApi.use(certificateDocumentsModule(store));
  return { store, ayesha, hamza };
}

test.describe("with the approve key alone", () => {
  test.use({ authUser: approver });

  test("reads, previews and approves a document from the queue", async ({
    page,
    mockApi,
    certificateApprovalsPage,
    signedIn: _signedIn,
  }) => {
    const { hamza } = stubQueue(mockApi);
    await certificateApprovalsPage.goto();
    await expect(certificateApprovalsPage.sectionLinks).toHaveText(["Approvals", "Reports"]);

    await certificateApprovalsPage.open(HAMZA).click();
    const sheet = certificateApprovalsPage.dialog("Good character");
    await expect(sheet.getByText("Waiting for a decision")).toBeVisible();
    const previewed = page.waitForRequest((request) => isApiCall(request, "GET", PREVIEW_PATH));
    const popup = page.waitForEvent("popup");
    await certificateApprovalsPage.submit(sheet, "Preview").click();
    await popup;
    expect(new URL((await previewed).url()).pathname).toContain(hamza.id);
    expect(mockApi.calls.some((call) => DOCUMENT_READ.test(call.path))).toBe(false);

    await certificateApprovalsPage.submit(sheet, "Approve").click();
    const dialog = certificateApprovalsPage.dialog("Approve this document?");
    await dialog.getByRole("textbox", { name: "Note (optional)" }).fill("Checked");
    const sent = page.waitForRequest((request) => isApiCall(request, "POST", APPROVE_PATH));
    await certificateApprovalsPage.submit(dialog, "Approve").click();

    expect((await sent).postDataJSON()).toEqual({ level: 1, note: "Checked" });
    await expect(page.getByText("Document approved.")).toBeVisible();
    await expect(sheet).toBeHidden();
    await expect(certificateApprovalsPage.open(HAMZA)).toBeHidden();
    await expect(certificateApprovalsPage.open(AYESHA)).toBeVisible();
    expect(hamza.status).toBe("approved");
  });

  test("never approves a step the approver did not see", async ({
    page,
    mockApi,
    certificateApprovalsPage,
    signedIn: _signedIn,
  }) => {
    const { store, ayesha } = stubQueue(mockApi);
    await certificateApprovalsPage.goto();
    await certificateApprovalsPage.decide(AYESHA, "Approve").click();
    const dialog = certificateApprovalsPage.dialog("Approve this document?");
    // A colleague approves step 1 while the dialog is open.
    store.updateStep(ayesha, { decision: "approved", approver_id: uuid() });

    await certificateApprovalsPage.submit(dialog, "Approve").click();

    await expect(dialog.getByText(CERTIFICATE_MESSAGES.movedOn)).toBeVisible();
    await expect(certificateApprovalsPage.submit(dialog, "Approve")).toBeDisabled();
    expect(store.currentStep(ayesha)?.level).toBe(2);
    await certificateApprovalsPage.submit(dialog, "Cancel").click();

    await expect(page.getByText("2 of 2", { exact: true })).toBeVisible();
    await certificateApprovalsPage.decide(AYESHA, "Approve").click();
    const sent = page.waitForRequest((request) => isApiCall(request, "POST", APPROVE_PATH));
    await certificateApprovalsPage.submit(dialog, "Approve").click();
    expect((await sent).postDataJSON()).toEqual({ level: 2 });
    await expect(page.getByText("Document approved.")).toBeVisible();
  });

  test("rejects only with a reason, and the document leaves the queue", async ({
    page,
    mockApi,
    certificateApprovalsPage,
    signedIn: _signedIn,
  }) => {
    const { ayesha } = stubQueue(mockApi);
    await certificateApprovalsPage.goto();

    await certificateApprovalsPage.decide(AYESHA, "Reject").click();
    const dialog = certificateApprovalsPage.dialog("Reject this document?");
    await certificateApprovalsPage.submit(dialog, "Reject").click();
    await expect(dialog.getByText("Say why you are rejecting it.")).toBeVisible();
    expect(mockApi.calls.some((call) => REJECT_PATH.test(call.path))).toBe(false);

    await dialog.getByRole("textbox", { name: "Reason" }).fill("Wrong date of birth");
    const sent = page.waitForRequest((request) => isApiCall(request, "POST", REJECT_PATH));
    await certificateApprovalsPage.submit(dialog, "Reject").click();

    expect((await sent).postDataJSON()).toEqual({ level: 1, reason: "Wrong date of birth" });
    await expect(page.getByText("Document rejected.")).toBeVisible();
    await expect(certificateApprovalsPage.open(AYESHA)).toBeHidden();
    expect(ayesha.status).toBe("rejected");
  });
});

test.describe("approving several", () => {
  test.use({ authUser: principal });

  test("names the document that was refused, with the server's reason", async ({
    mockApi,
    certificateApprovalsPage,
    signedIn: _signedIn,
  }) => {
    const { store, ayesha, hamza } = stubQueue(mockApi, principal);
    await certificateApprovalsPage.goto();
    await certificateApprovalsPage.select(AYESHA).click();
    await certificateApprovalsPage.select(HAMZA).click();
    await certificateApprovalsPage.approveSelected.click();
    // Given to somebody else after the queue was read.
    store.updateStep(ayesha, { assignee_user_id: uuid(), assignee_name: "Bilal Ahmed" });

    const dialog = certificateApprovalsPage.dialog("Approve 2 documents?");
    await certificateApprovalsPage.submit(dialog, "Approve").click();

    await expect(dialog.getByText("1 document approved.")).toBeVisible();
    const left = dialog
      .getByRole("list", { name: "Documents left as they were" })
      .getByRole("listitem");
    await expect(left).toHaveCount(1);
    await expect(left).toContainText(AYESHA);
    await expect(left).toContainText(CERTIFICATE_MESSAGES.assignedElsewhere);
    expect(hamza.status).toBe("approved");
    expect(ayesha.status).toBe("pending_approval");
  });
});

test.describe("phone-width layout", () => {
  test.use({ authUser: approver, viewport: PHONE });

  test("fits a 390px screen: the queue, a document and a decision never scroll sideways", async ({
    page,
    mockApi,
    certificateApprovalsPage,
    signedIn: _signedIn,
  }) => {
    stubQueue(mockApi);
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );

    await certificateApprovalsPage.goto();
    await expect(certificateApprovalsPage.open(AYESHA)).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);

    await certificateApprovalsPage.open(AYESHA).click();
    const sheet = certificateApprovalsPage.dialog("Good character");
    await expect(certificateApprovalsPage.submit(sheet, "Approve")).toBeInViewport();
    expect(await overflow()).toBeLessThanOrEqual(0);

    await certificateApprovalsPage.submit(sheet, "Reject").click();
    const dialog = certificateApprovalsPage.dialog("Reject this document?");
    await expect(certificateApprovalsPage.submit(dialog, "Reject")).toBeInViewport();
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
});
