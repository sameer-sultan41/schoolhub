import type { PermissionKey } from "@schoolhub/types";
import { expect, test } from "@/fixtures";
import { buildRole, buildUser, uuid } from "@/data/factories";
import { isApiCall } from "@/lib/request-matchers";
import { buildCertificateTemplate, CertificatesStore, certificatesModule } from "@/mocks";

/**
 * Certificate templates and settings against a stubbed API: a draft is opened from the list,
 * edited, saved, previewed and activated in place of the version in use; an AI draft replaces the
 * wording only once confirmed and is not saved by itself; the settings send what changed. Whether
 * the server agrees is the Django suite's job (`apps/certificates_documents/`).
 */

const PERMISSIONS: PermissionKey[] = [
  "certificates.template.view",
  "certificates.template.create",
  "certificates.template.update",
  "school.settings.view",
  "school.settings.update",
];

const PHONE = { width: 390, height: 844 };

const TEMPLATE_PATH = /\/document-templates\/[^/:]+$/;
const PREVIEW_PATH = /\/document-templates\/[^/]+:preview$/;
const DRAFT_PATH = /\/document-templates:draft-with-ai$/;
const SETTINGS_PATH = /\/certificate-settings$/;

const admin = buildUser({
  id: uuid(),
  full_name: "Sana Malik",
  permissions: PERMISSIONS,
  roles: [buildRole({ slug: "school_admin", name: "School Admin", scope: "all" })],
});

test.use({ authUser: admin });

test("edits a draft from the list, previews it and puts it in use", async ({
  page,
  mockApi,
  certificateTemplatesPage,
  signedIn: _signedIn,
}) => {
  const active = buildCertificateTemplate({ status: "active" });
  const draft = buildCertificateTemplate({ version: 2 });
  mockApi.use(certificatesModule(new CertificatesStore({ templates: [active, draft] })));

  await certificateTemplatesPage.goto();
  await certificateTemplatesPage.editRow("Good character", 2).click();
  await expect(certificateTemplatesPage.wording).toHaveValue(draft.body_html);

  const wording = "<p>{{student.full_name}} was honest and polite.</p>";
  await certificateTemplatesPage.wording.fill(wording);
  const saved = page.waitForRequest((request) => isApiCall(request, "PATCH", TEMPLATE_PATH));
  await certificateTemplatesPage.saveDraft.click();
  expect((await saved).postDataJSON()).toMatchObject({ body_html: wording });
  await expect(page.getByText("Draft saved.")).toBeVisible();

  const previewed = page.waitForRequest((request) => isApiCall(request, "POST", PREVIEW_PATH));
  const popup = page.waitForEvent("popup");
  await certificateTemplatesPage.preview.click();
  await popup;
  expect(new URL((await previewed).url()).pathname).toContain(draft.id);

  await certificateTemplatesPage.activate.click();
  const dialog = certificateTemplatesPage.confirmation("Activate Good character, version 2?");
  await expect(dialog.getByText("It replaces Good character, version 1")).toBeVisible();
  await dialog.getByRole("button", { name: "Activate", exact: true }).click();
  await expect(page.getByText("Good character, version 2, is active.")).toBeVisible();
  await expect(certificateTemplatesPage.saveDraft).toBeHidden();
});

test("fills the wording from an AI draft once the replacement is confirmed", async ({
  page,
  mockApi,
  certificateTemplatesPage,
  signedIn: _signedIn,
}) => {
  const template = buildCertificateTemplate();
  const store = new CertificatesStore({ templates: [template] });
  const original = template.body_html;
  mockApi.use(certificatesModule(store));

  await certificateTemplatesPage.goto();
  await certificateTemplatesPage.editRow("Good character", 1).click();
  await certificateTemplatesPage.aiInstructions.fill("Say the student was honest and polite.");
  await certificateTemplatesPage.draftWithAi.click();

  const drafted = page.waitForRequest((request) => isApiCall(request, "POST", DRAFT_PATH));
  await certificateTemplatesPage
    .confirmation("Replace the wording?")
    .getByRole("button", { name: "Replace", exact: true })
    .click();
  expect((await drafted).postDataJSON()).toMatchObject({
    instructions: "Say the student was honest and polite.",
  });

  await expect(certificateTemplatesPage.wording).toHaveValue(store.draft.body_html);
  await expect(certificateTemplatesPage.aiLabel).toBeVisible();
  // Nothing is saved until a person saves it.
  expect(template.body_html).toBe(original);
});

test("saves a role as the default approver, then the dues rule on its own", async ({
  page,
  mockApi,
  certificateSettingsPage,
  signedIn: _signedIn,
}) => {
  const principal = { id: uuid(), name: "Principal" };
  mockApi.use(certificatesModule(new CertificatesStore({ roles: [principal] })));

  await certificateSettingsPage.goto();
  await certificateSettingsPage.approver(1).click();
  await expect(certificateSettingsPage.option("Their manager")).toHaveCount(0);
  await certificateSettingsPage.option("A role").click();
  await certificateSettingsPage.role(1).click();
  await certificateSettingsPage.option("Principal").click();

  const chainSaved = page.waitForRequest((request) => isApiCall(request, "PATCH", SETTINGS_PATH));
  await certificateSettingsPage.save.click();
  expect((await chainSaved).postDataJSON()).toEqual({
    default_approval_chain: [{ kind: "role", role_id: principal.id }],
  });
  await expect(page.getByText("Certificate settings saved.")).toBeVisible();

  await certificateSettingsPage.clearDues.click();
  const duesSaved = page.waitForRequest((request) => isApiCall(request, "PATCH", SETTINGS_PATH));
  await certificateSettingsPage.save.click();
  expect((await duesSaved).postDataJSON()).toEqual({ tc_requires_clear_dues: false });
});

test.describe("phone-width layout", () => {
  test.use({ viewport: PHONE });

  test("fits a 390px screen: the list, the editor and the settings never scroll sideways", async ({
    page,
    mockApi,
    certificateTemplatesPage,
    certificateSettingsPage,
    signedIn: _signedIn,
  }) => {
    mockApi.use(
      certificatesModule(new CertificatesStore({ templates: [buildCertificateTemplate()] })),
    );
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );

    await certificateTemplatesPage.goto();
    await expect(certificateTemplatesPage.editRow("Good character", 1)).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);

    await certificateTemplatesPage.editRow("Good character", 1).click();
    await expect(certificateTemplatesPage.wording).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);

    await certificateSettingsPage.goto();
    await expect(certificateSettingsPage.clearDues).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
});
