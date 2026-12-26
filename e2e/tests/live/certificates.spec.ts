import type { ApiClient, ApiSchemas } from "@schoolhub/api-client";
import { expect, test } from "@/fixtures";
import { liveExamTimeout, principalSession } from "@/lib/live-exams";
import { awaitJobResult } from "@/lib/live-jobs";
import { E2E_SCHOOL_NAME, E2E_UNLINKED_STUDENT_ADMISSION_NUMBER } from "@/lib/seed-constants";

/**
 * One certificate's whole life against the real API, worker and storage: a template, a document
 * prepared from it, a second person's approval, the numbered certificate and its PDF, then the
 * public check before and after it is revoked.
 *
 * The school's side goes through the API; the mocked lane covers those screens. The reader's side
 * is the browser, signed out, at the address the certificate itself carries. That address is on the
 * bare app host while the rest of the lane uses `localhost`, so only this lane proves that the
 * API's CORS list lets the page read the answer.
 *
 * Every row is new to the run (`code` is unique per template, and only one version of a code can
 * be active), so it runs again on the same database. The student is the seeded one with no
 * guardian, so no family is notified. Two checks per run, of the 30 a minute one address may make.
 */

type Template = ApiSchemas["DocumentTemplate"];
type PreparedDocument = ApiSchemas["GeneratedDocument"];
type Issued = ApiSchemas["CertificateRenderAccepted"];
type Certificate = ApiSchemas["IssuedCertificate"];

// The reader has no session, and must not need one.
test.use({ storageState: { cookies: [], origins: [] } });

async function seededStudentId(admin: ApiClient): Promise<string> {
  const { data } = await admin.get<{ id: string; admission_number: string }[]>("/students", {
    query: { search: E2E_UNLINKED_STUDENT_ADMISSION_NUMBER },
  });
  const student = data.find(
    (row) => row.admission_number === E2E_UNLINKED_STUDENT_ADMISSION_NUMBER,
  );
  if (!student) {
    throw new Error(
      `${E2E_UNLINKED_STUDENT_ADMISSION_NUMBER} is missing: run manage.py seed_e2e_data`,
    );
  }
  return student.id;
}

async function activeTemplate(admin: ApiClient): Promise<Template> {
  const code = `e2e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const { data: draft } = await admin.post<Template>("/document-templates", {
    name: `E2E bonafide ${code}`,
    code,
    category: "bonafide",
    subject_type: "student",
    body_html: "<p>{{student.full_name}} is a student of this school.</p>",
    merge_fields: [{ key: "student.full_name" }],
    requires_approval: true,
    one_per_session: false,
    approval_chain: [{ kind: "any" }],
  });
  const { data: active } = await admin.post<Template>(`/document-templates/${draft.id}:activate`);
  expect(active.status).toBe("active");
  return active;
}

/** Prepared and submitted by the admin, who may not approve it, then approved by the principal. */
async function approvedDocument(admin: ApiClient): Promise<PreparedDocument> {
  const template = await activeTemplate(admin);
  const { data: draft } = await admin.post<PreparedDocument>("/generated-documents", {
    document_template_id: template.id,
    student_id: await seededStudentId(admin),
  });
  const path = `/generated-documents/${draft.id}`;
  const { data: submitted } = await admin.post<PreparedDocument>(`${path}:submit-for-approval`);
  expect(submitted.status).toBe("pending_approval");

  await expect(admin.post(`${path}:approve`, { level: 1 })).rejects.toMatchObject({ status: 422 });
  const principal = await principalSession();
  const { data: approved } = await principal.post<PreparedDocument>(`${path}:approve`, {
    level: 1,
  });
  expect(approved.status).toBe("approved");
  return approved;
}

test("a certificate is issued, checked by anyone, then revoked, and another school never sees it", async ({
  page,
  verifyPage,
  liveApiClient,
  liveOtherTenantApiClient,
}) => {
  test.setTimeout(liveExamTimeout(1));
  const document = await approvedDocument(liveApiClient);

  const { data: issued } = await liveApiClient.post<Issued>(
    `/generated-documents/${document.id}:issue`,
    {},
    { idempotencyKey: `e2e-issue-${document.id}` },
  );
  const { certificate } = issued;
  await awaitJobResult(liveApiClient, issued.job_id);

  await test.step("the PDF is stored and downloads", async () => {
    const { data } = await liveApiClient.get<ApiSchemas["CertificateDownload"]>(
      `/issued-certificates/${certificate.id}:download`,
    );
    const pdf = await fetch(data.download_url);
    expect(pdf.status).toBe(200);
    expect((await pdf.text()).slice(0, 5)).toBe("%PDF-");
  });

  await test.step("a reader who opens its link sees that it is valid", async () => {
    const response = await page.goto(certificate.verification_url);

    expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
    await expect(verifyPage.verdict).toHaveText("This certificate is valid");
    for (const fact of ["Bonafide certificate", certificate.holder_name, E2E_SCHOOL_NAME]) {
      await expect(verifyPage.result.getByText(fact, { exact: true })).toBeVisible();
    }
    await expect(page).toHaveURL(certificate.verification_url);
  });

  await test.step("the other school gets 404 for all of it", async () => {
    for (const path of [
      `/generated-documents/${document.id}`,
      `/issued-certificates/${certificate.id}`,
      `/issued-certificates/${certificate.id}:download`,
    ]) {
      await expect(liveOtherTenantApiClient.get(path), path).rejects.toMatchObject({ status: 404 });
    }
    await expect(
      liveOtherTenantApiClient.post(`/issued-certificates/${certificate.id}:revoke`, {
        reason: "Not ours.",
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  await test.step("once revoked, the same link says so", async () => {
    const { data: revoked } = await liveApiClient.post<Certificate>(
      `/issued-certificates/${certificate.id}:revoke`,
      { reason: "E2E: issued by mistake." },
    );
    expect(revoked.status).toBe("revoked");

    await page.reload();

    await expect(verifyPage.verdict).toHaveText("Not valid: this certificate has been revoked");
    await expect(verifyPage.result).not.toContainText("This certificate is valid");
  });
});
