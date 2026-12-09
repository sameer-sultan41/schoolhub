import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError, Services, type PlatformTemplate, type TemplateOverrideRecord } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";

import { TemplateCatalog } from "../template-catalog";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

jest.mock("@/services", () =>
  jest
    .requireActual<{ templatesServicesMock: () => unknown }>("./templates-services-mock")
    .templatesServicesMock(),
);

const listPlatformTemplates = mocked(Services.notificationTemplates.listPlatformTemplates);
const listTemplateOverrides = mocked(Services.notificationTemplates.listTemplateOverrides);
const createTemplateOverride = mocked(Services.notificationTemplates.createTemplateOverride);
const deleteTemplateOverride = mocked(Services.notificationTemplates.deleteTemplateOverride);

const CODE = "communication.notice-published";
const DESCRIPTION = "A formal notice has been published.";
const VARIABLES = ["notice.body", "notice.notice_no", "notice.title"];

// As `apps/communication/notifications.py` registers them.
const EMAIL: PlatformTemplate = {
  code: CODE,
  channel: "email",
  subject: "Notice {{ notice.notice_no }}: {{ notice.title }}",
  body: "{{ notice.body }}",
  variables: VARIABLES,
  description: DESCRIPTION,
};
const SMS: PlatformTemplate = {
  code: CODE,
  channel: "sms",
  subject: null,
  body: "Notice {{ notice.notice_no }}: {{ notice.title }}",
  variables: VARIABLES,
  description: DESCRIPTION,
};

const EMAIL_OVERRIDE: TemplateOverrideRecord = {
  id: "f1111111-1111-4111-8111-111111111111",
  code: CODE,
  name: "Our notice email",
  channel: "email",
  locale: "en",
  subject: "New notice: {{ notice.title }}",
  body: "Please read: {{ notice.body }}",
  variables: ["notice.body", "notice.title"],
  is_system: false,
  is_active: true,
  created_at: "2026-11-20T09:00:00Z",
  updated_at: "2026-11-20T09:00:00Z",
};

const rowOf = (channel: string) =>
  within(screen.getByRole("listitem", { name: `${DESCRIPTION}, ${channel}` }));

function asUser(...keys: PermissionKey[]) {
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(
    buildUser(["communication.template.view", ...keys]),
  );
}

async function renderCatalog() {
  renderWithClient(
    <>
      <UserLoaded />
      <TemplateCatalog />
    </>,
  );
  await screen.findByText(USER_LOADED);
  await screen.findByRole("listitem", { name: `${DESCRIPTION}, Email` });
  return userEvent.setup();
}

describe("TemplateCatalog", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setUrl("/communication/templates");
    asUser("communication.template.update");
    listPlatformTemplates.mockResolvedValue([EMAIL, SMS]);
    listTemplateOverrides.mockResolvedValue([EMAIL_OVERRIDE]);
  });

  it("marks overridden rows", async () => {
    await renderCatalog();

    expect(rowOf("Email").getByText("Overridden")).toBeInTheDocument();
    expect(rowOf("SMS").getByText("Default")).toBeInTheDocument();
  });

  it("creating an override posts code, channel, locale en and the prefilled name", async () => {
    createTemplateOverride.mockResolvedValue({ ...EMAIL_OVERRIDE, channel: "sms", subject: null });
    const user = await renderCatalog();

    await user.click(rowOf("SMS").getByRole("button", { name: "Override" }));
    await user.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createTemplateOverride).toHaveBeenCalledWith({
        code: CODE,
        channel: "sms",
        locale: "en",
        name: DESCRIPTION,
        subject: null,
        body: SMS.body,
        is_active: true,
      });
    });
  });

  it("hides subject for sms", async () => {
    const user = await renderCatalog();

    await user.click(rowOf("SMS").getByRole("button", { name: "Override" }));

    expect(await screen.findByLabelText("Message")).toBeInTheDocument();
    expect(screen.queryByLabelText("Subject")).not.toBeInTheDocument();
    expect(screen.getByText(/characters, 1 SMS/)).toBeInTheDocument();
  });

  it("rejects an undeclared placeholder before sending", async () => {
    const user = await renderCatalog();

    await user.click(rowOf("SMS").getByRole("button", { name: "Override" }));
    const body = await screen.findByLabelText("Message");
    await user.clear(body);
    await user.type(body, "Hello {{{{ student.name }}");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("This template has no variable named: student.name."),
    ).toBeInTheDocument();
    expect(createTemplateOverride).not.toHaveBeenCalled();
  });

  it("inserts a variable chip into the body", async () => {
    const user = await renderCatalog();

    await user.click(rowOf("SMS").getByRole("button", { name: "Override" }));
    const body = await screen.findByLabelText("Message");
    await user.clear(body);
    await user.click(screen.getByRole("button", { name: "Insert {{ notice.title }}" }));

    expect(body).toHaveValue("{{ notice.title }}");
  });

  it("maps the server's undeclared_variables under body", async () => {
    createTemplateOverride.mockRejectedValue(
      new ApiError({
        code: "domain_rule_violation",
        message:
          "This template uses variables the platform template does not declare: notice.secret.",
        status: 422,
        url: "/notification-templates",
        meta: { undeclared_variables: ["notice.secret"] },
      }),
    );
    const user = await renderCatalog();

    await user.click(rowOf("SMS").getByRole("button", { name: "Override" }));
    await user.click(await screen.findByRole("button", { name: "Save" }));

    // Under the field, in the client check's words; the server's own sentence never shows.
    expect(
      await screen.findByText("This template has no variable named: notice.secret."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/does not declare/)).not.toBeInTheDocument();
  });

  it("reset deletes the override and the row shows Default", async () => {
    deleteTemplateOverride.mockResolvedValue(undefined);
    const user = await renderCatalog();
    listTemplateOverrides.mockResolvedValue([]);

    await user.click(rowOf("Email").getByRole("button", { name: "Reset to default" }));
    await user.click(await screen.findByRole("button", { name: "Reset" }));

    expect(deleteTemplateOverride).toHaveBeenCalledWith(EMAIL_OVERRIDE.id);
    await waitFor(() => {
      expect(rowOf("Email").getByText("Default")).toBeInTheDocument();
    });
  });

  it("read-only without template.update", async () => {
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(
      buildUser(["communication.template.view"]),
    );
    const user = await renderCatalog();

    expect(rowOf("SMS").queryByRole("button", { name: "Override" })).not.toBeInTheDocument();
    expect(rowOf("Email").queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(
      rowOf("Email").queryByRole("button", { name: "Reset to default" }),
    ).not.toBeInTheDocument();
    await user.click(rowOf("Email").getByRole("button", { name: "View text" }));
    expect(await screen.findByText("Please read: {{ notice.body }}")).toBeInTheDocument();
  });

  it("shows only overridden rows when asked", async () => {
    setUrl("/communication/templates?overridden=1");
    await renderCatalog();

    expect(screen.queryByRole("listitem", { name: `${DESCRIPTION}, SMS` })).not.toBeInTheDocument();
  });
});
