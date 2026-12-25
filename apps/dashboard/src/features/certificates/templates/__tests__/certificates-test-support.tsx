import type { ReactElement } from "react";
import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services, type CertificateTemplate } from "@/services";
import {
  CATALOGUE,
  certificateStarter,
  certificateTemplate,
  ROLE_ID,
  TEMPLATE_ID,
} from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";

import { TemplatePage } from "../editor/template-page";

/** Shared setup for the template tests; each file keeps its own `jest.mock` calls (hoisting). */

export const fetchTemplatePage = mocked(Services.certificates.fetchTemplatePage);
export const fetchTemplate = mocked(Services.certificates.fetchTemplate);
export const fetchActiveVersion = mocked(Services.certificates.fetchActiveVersion);
export const createTemplate = mocked(Services.certificates.createTemplate);
export const updateTemplate = mocked(Services.certificates.updateTemplate);
export const activateTemplate = mocked(Services.certificates.activateTemplate);
export const startNewVersion = mocked(Services.certificates.startNewVersion);
export const deactivateTemplate = mocked(Services.certificates.deactivateTemplate);
export const previewTemplate = mocked(Services.certificates.previewTemplate);
export const fetchStarters = mocked(Services.certificates.fetchStarters);
export const fetchMergeFields = mocked(Services.certificates.fetchMergeFields);
export const fetchApproverRoles = mocked(Services.certificates.fetchApproverRoles);
export const draftTemplateWithAi = mocked(Services.certificates.draftTemplateWithAi);
export const fetchCertificateSettings = mocked(Services.certificates.fetchCertificateSettings);
export const updateCertificateSettings = mocked(Services.certificates.updateCertificateSettings);
export const fetchCurrentUser = mocked(Services.auth.fetchCurrentUser);
export const uploadFile = mocked(Services.files.uploadFile);

/** The keys `it_admin` holds: it writes templates but can't take one out of use. */
export const IT_ADMIN: PermissionKey[] = [
  "certificates.template.view",
  "certificates.template.create",
  "certificates.template.update",
];
export const ADMIN: PermissionKey[] = [...IT_ADMIN, "certificates.template.delete"];
export const VIEWER: PermissionKey[] = ["certificates.template.view"];

export function asUser(keys: PermissionKey[]) {
  fetchCurrentUser.mockResolvedValue(buildUser(keys));
}

/** A 422 naming `field`, as the API refuses a broken rule. */
export function refusal(field: string, issue: string, meta?: Record<string, unknown>) {
  return new ApiError({
    code: "domain_rule_violation",
    message: "The request could not be processed.",
    status: 422,
    url: "/document-templates",
    details: [{ field, issue }],
    meta,
  });
}

/** The `beforeEach` of every template test: an administrator, and every read answered. */
export function stubCertificates(url: string) {
  jest.clearAllMocks();
  setUrl(url);
  asUser(ADMIN);
  fetchTemplatePage.mockResolvedValue(numberedPage([]));
  fetchTemplate.mockResolvedValue(certificateTemplate());
  fetchActiveVersion.mockResolvedValue(null);
  fetchStarters.mockResolvedValue([certificateStarter()]);
  fetchMergeFields.mockResolvedValue(CATALOGUE);
  fetchApproverRoles.mockResolvedValue([{ id: ROLE_ID, name: "Principal" }]);
}

/** Renders `ui` and waits for the viewer's permissions. `refetchAll` reads everything again, as a
 * reconnect does, and lets the results reach the screen. */
export async function openScreen(ui: ReactElement) {
  const { queryClient } = renderWithClient(
    <>
      <UserLoaded />
      {ui}
    </>,
  );
  await screen.findByText(USER_LOADED);
  const refetchAll = () =>
    act(async () => {
      await queryClient.invalidateQueries();
      // TanStack Query hands results to React on a zero timeout.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  return { user: userEvent.setup(), refetchAll, queryClient };
}

/** `openScreen` for a test that never refetches. */
export async function renderScreen(ui: ReactElement) {
  return (await openScreen(ui)).user;
}

/** Opens a template's own page and waits for its form. */
export async function openTemplate(overrides: Partial<CertificateTemplate> = {}) {
  fetchTemplate.mockResolvedValue(certificateTemplate(overrides));
  const user = await renderScreen(<TemplatePage templateId={TEMPLATE_ID} />);
  await screen.findByRole("textbox", { name: "Wording" });
  return user;
}

/** The content the last save sent. */
export function savedContent() {
  return updateTemplate.mock.calls.at(-1)?.[1];
}

/** Picks a field from the body's merge-field menu, once the catalogue has loaded. */
export async function insertField(user: ReturnType<typeof userEvent.setup>, field: string) {
  await waitFor(() => {
    expect(button("Insert a merge field")).toBeEnabled();
  });
  await user.click(button("Insert a merge field"));
  await user.click(await screen.findByRole("menuitem", { name: field }));
}

export function wording() {
  return screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Wording" });
}

export function button(name: string) {
  return screen.getByRole("button", { name });
}

/** Tries every way out of the open dialog while its request waits for an answer. */
export async function expectHeldOpen(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => {
    expect(button("Cancel")).toBeDisabled();
  });
  expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(button("Cancel")).toBeInTheDocument();
}
