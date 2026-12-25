import type { PermissionKey } from "@schoolhub/types";
import { expect, test } from "@/fixtures";
import { buildUser, ORG_IDS, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import { isApiCall } from "@/lib/request-matchers";
import {
  buildCampus,
  buildCertificateDocument,
  buildCertificateTemplate,
  buildIssuedCertificate,
  buildStudent,
  type CertificateDocumentRecord,
  certificateDocumentsModule,
  CertificateDocumentsStore,
  certificateRegistryModule,
  CertificateRegistryStore,
  certificatesModule,
  CertificatesStore,
  type IssuedCertificateRecord,
  jobsModule,
  type MockApi,
  REGISTRY_MESSAGES,
  schoolOrganizationModule,
  serveExportFile,
  studentsModule,
} from "@/mocks";

/**
 * Issued certificates against a stubbed API: a document is issued once however fast the button is
 * pressed, a PDF goes from "Preparing" to a download or a retry, and a certificate is duplicated
 * and revoked. Whether the server agrees is the Django suite's job (`apps/certificates_documents/`).
 */

const ISSUER_PERMISSIONS: PermissionKey[] = [
  "certificates.document.view",
  "certificates.template.view",
  "certificates.certificate.issue",
  "certificates.certificate.revoke",
];
const PROFILE_PERMISSIONS: PermissionKey[] = [
  ...SCHOOL_ADMIN_PERMISSIONS,
  "certificates.document.view",
];

const BULK_ISSUE_PATH = /\/generated-documents:bulk-issue$/;
const REVOKE_PATH = /\/issued-certificates\/[^/]+:revoke$/;

const AYESHA = "Good character for Ayesha Khan";
const HAMZA = "Good character for Hamza Ali";
const SERIAL = "CHR/2026-27/00001";
const NEXT_SERIAL = "CHR/2026-27/00002";
const REASON = "Printed with the wrong class.";

const issuer = buildUser({
  id: uuid(),
  full_name: "Sana Malik",
  permissions: ISSUER_PERMISSIONS,
});

const template = buildCertificateTemplate({ status: "active" });
const campuses = [buildCampus({ id: ORG_IDS.mainCampus, name: "Main Campus" })];

interface Seed {
  documents?: CertificateDocumentRecord[];
  certificates?: IssuedCertificateRecord[];
}

/** A fresh server per test. */
function stubRegistry(mockApi: MockApi, { documents = [], certificates = [] }: Seed = {}) {
  const registry = new CertificateRegistryStore(issuer, certificates);
  mockApi.use(
    schoolOrganizationModule({ campuses }),
    certificatesModule(new CertificatesStore({ templates: [template] })),
    certificateDocumentsModule(
      new CertificateDocumentsStore({ user: issuer, templates: [template], documents, registry }),
    ),
    certificateRegistryModule(registry),
    jobsModule(registry.jobsOptions()),
  );
  return registry;
}

const approved = (overrides: Partial<CertificateDocumentRecord> = {}) =>
  buildCertificateDocument({
    document_template_id: template.id,
    status: "approved",
    ...overrides,
  });

test.describe("the office issuing certificates", () => {
  test.use({ authUser: issuer });

  test("a double click issues one certificate, whose PDF is then downloaded", async ({
    page,
    mockApi,
    certificateDocumentsPage,
    certificateRegistryPage,
    signedIn: _signedIn,
  }) => {
    const registry = stubRegistry(mockApi, { documents: [approved()] });
    await serveExportFile(page, "certificate.pdf");
    await certificateDocumentsPage.goto();

    await certificateDocumentsPage.act(AYESHA, "Issue certificate");
    const question = certificateDocumentsPage.dialog("Issue this certificate?");
    await certificateDocumentsPage.submit(question, "Issue").dblclick();

    const issued = certificateDocumentsPage.dialog("Certificate issued");
    await expect(issued.getByText(SERIAL)).toBeVisible();
    await expect(issued.getByText("Preparing PDF")).toBeVisible();
    expect(new Set(registry.issueKeys).size).toBe(1);
    expect(registry.issueKeys[0]).toBeTruthy();
    expect(registry.certificates).toHaveLength(1);

    // The tab still follows the job on another screen.
    await certificateRegistryPage.goto();
    const row = certificateRegistryPage.row(SERIAL);
    await expect(row.getByText("Preparing PDF")).toBeVisible();
    registry.finishRenders();
    await expect(certificateRegistryPage.download(SERIAL)).toBeVisible();
    const download = page.waitForEvent("download");
    await certificateRegistryPage.download(SERIAL).click();

    expect((await download).suggestedFilename()).toBe("certificate.pdf");
  });

  test("a group is issued, naming the document that was refused", async ({
    page,
    mockApi,
    certificateDocumentsPage,
    signedIn: _signedIn,
  }) => {
    const ayesha = approved();
    const hamza = approved({ subject_name: "Hamza Ali" });
    const registry = stubRegistry(mockApi, { documents: [ayesha, hamza] });
    await certificateDocumentsPage.goto();
    await certificateDocumentsPage.select(AYESHA).check();
    await certificateDocumentsPage.select(HAMZA).check();
    await certificateDocumentsPage.issueSelected.click();
    const dialog = certificateDocumentsPage.dialog("Issue 2 certificates?");
    await expect(dialog).toBeVisible();

    // Somebody else cancels one while the dialog is open.
    hamza.status = "cancelled";
    const sent = page.waitForRequest((request) => isApiCall(request, "POST", BULK_ISSUE_PATH));
    await certificateDocumentsPage.submit(dialog, "Issue").click();

    const { ids } = (await sent).postDataJSON() as { ids: string[] };
    expect([...ids].sort()).toEqual([ayesha.id, hamza.id].sort());
    await expect(
      dialog.getByText("1 certificate issued. Its PDF will be in the registry."),
    ).toBeVisible();
    const refused = dialog
      .getByRole("list", { name: "Documents left as they were" })
      .getByRole("listitem");
    await expect(refused).toHaveCount(1);
    await expect(refused).toContainText(HAMZA);
    await expect(refused).toContainText(REGISTRY_MESSAGES.notApproved);
    expect(registry.certificates.map((row) => row.document_id)).toEqual([ayesha.id]);
  });

  test("a PDF that wasn't made is retried until it is there", async ({
    mockApi,
    certificateRegistryPage,
    signedIn: _signedIn,
  }) => {
    const anHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const registry = stubRegistry(mockApi, {
      certificates: [buildIssuedCertificate({ has_pdf: false, issued_at: anHourAgo })],
    });
    await certificateRegistryPage.goto();
    const row = certificateRegistryPage.row(SERIAL);
    await expect(row.getByText("PDF not made")).toBeVisible();

    await certificateRegistryPage.retry(SERIAL).click();
    await expect(row.getByText("Preparing PDF")).toBeVisible();
    registry.failRenders();
    await expect(row.getByText("PDF not made")).toBeVisible();

    await certificateRegistryPage.retry(SERIAL).click();
    await expect(row.getByText("Preparing PDF")).toBeVisible();
    registry.finishRenders();
    await expect(certificateRegistryPage.download(SERIAL)).toBeVisible();
    await expect(certificateRegistryPage.retry(SERIAL)).toHaveCount(0);
  });

  test("a duplicate gets its own number and leaves the original valid", async ({
    page,
    mockApi,
    certificateRegistryPage,
    signedIn: _signedIn,
  }) => {
    const original = buildIssuedCertificate();
    const registry = stubRegistry(mockApi, { certificates: [original] });
    await certificateRegistryPage.goto();

    await certificateRegistryPage.act(SERIAL, "Issue duplicate");
    const question = certificateRegistryPage.confirmation;
    await expect(question).toContainText(SERIAL);
    await certificateRegistryPage.submit(question, "Issue duplicate").click();
    const issued = certificateRegistryPage.dialog("Duplicate issued");
    await expect(issued.getByText(NEXT_SERIAL)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(issued).toBeHidden();
    await expect(
      certificateRegistryPage.row(NEXT_SERIAL).getByText("Duplicate", { exact: true }),
    ).toBeVisible();
    await expect(
      certificateRegistryPage.row(SERIAL).getByText("Issued", { exact: true }),
    ).toBeVisible();
    expect(registry.certificates[1]?.original_certificate_id).toBe(original.id);
  });

  test("revoking warns about duplicates, asks why, and revokes them too", async ({
    page,
    mockApi,
    certificateRegistryPage,
    signedIn: _signedIn,
  }) => {
    const original = buildIssuedCertificate();
    const registry = stubRegistry(mockApi, {
      certificates: [
        original,
        buildIssuedCertificate({
          serial_number: NEXT_SERIAL,
          is_duplicate: true,
          original_certificate_id: original.id,
        }),
      ],
    });
    await certificateRegistryPage.goto();

    await certificateRegistryPage.act(SERIAL, "Revoke");
    const dialog = certificateRegistryPage.dialog(`Revoke ${SERIAL}?`);
    await expect(dialog.getByText(/Its duplicates are revoked too\./)).toBeVisible();
    await dialog.getByRole("textbox", { name: /^Reason/ }).fill(REASON);
    const sent = page.waitForRequest((request) => isApiCall(request, "POST", REVOKE_PATH));
    await certificateRegistryPage.submit(dialog, "Revoke").click();

    expect((await sent).postDataJSON()).toEqual({ reason: REASON });
    await expect(page.getByText(`Certificate ${SERIAL} revoked.`)).toBeVisible();
    for (const serial of [SERIAL, NEXT_SERIAL]) {
      await expect(
        certificateRegistryPage.row(serial).getByText("Revoked", { exact: true }),
      ).toBeVisible();
    }
    expect(registry.revokeKeys).toEqual([expect.any(String)]);
  });
});

test.describe("a student's profile", () => {
  test.use({ authUser: buildUser({ id: uuid(), permissions: PROFILE_PERMISSIONS }) });

  test("lists that student's certificates and nobody else's", async ({
    mockApi,
    studentsPage,
    studentDetailPage,
    signedIn: signedInUser,
  }) => {
    const student = buildStudent({ id: uuid() });
    const registry = new CertificateRegistryStore(signedInUser, [
      buildIssuedCertificate({ student_id: student.id }),
      buildIssuedCertificate({ serial_number: NEXT_SERIAL, holder_name: "Hamza Ali" }),
    ]);
    mockApi.use(
      schoolOrganizationModule({ campuses }),
      studentsModule({ students: [student] }),
      certificateRegistryModule(registry),
    );
    await studentsPage.goto();
    await studentsPage.openStudent("Ayesha Khan");
    await studentDetailPage.openTab("Certificates");

    const items = studentDetailPage.sheet
      .getByRole("list", { name: "Issued certificates" })
      .getByRole("listitem");
    await expect(items).toHaveCount(1);
    await expect(items).toContainText(SERIAL);
  });
});

test.describe("phone-width layout", () => {
  test.use({ viewport: { width: 390, height: 844 }, authUser: issuer });

  test("fits a 390px screen: the registry and a certificate never scroll sideways", async ({
    page,
    mockApi,
    certificateRegistryPage,
    signedIn: _signedIn,
  }) => {
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    stubRegistry(mockApi, { certificates: [buildIssuedCertificate()] });
    await certificateRegistryPage.goto();
    await expect(certificateRegistryPage.open(SERIAL)).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);

    await certificateRegistryPage.open(SERIAL).click();
    await expect(certificateRegistryPage.dialog(SERIAL)).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
});
