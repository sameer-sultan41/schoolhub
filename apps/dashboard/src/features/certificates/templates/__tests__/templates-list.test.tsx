import { screen, waitFor } from "@testing-library/react";

import {
  certificateTemplateRow,
  OTHER_TEMPLATE_ID,
  TEMPLATE_ID,
} from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { lastArg, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { renderWithClient } from "@/test-utils";

import { TemplatesTable } from "../templates-table";
import { TemplatesToolbar } from "../templates-toolbar";
import {
  asUser,
  fetchCurrentUser,
  fetchTemplatePage,
  IT_ADMIN,
  renderScreen,
  stubCertificates,
  VIEWER,
} from "./certificates-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>("./certificates-services-mock")
    .certificatesServicesMock(),
);

const LIST_URL = "/certificates/templates";
const DRAFT = certificateTemplateRow({ name: "Good conduct" });
const ACTIVE = certificateTemplateRow({
  id: OTHER_TEMPLATE_ID,
  name: "Experience",
  category: "staff_experience_letter",
  subject_type: "staff",
  locale: "ur",
  version: 3,
  status: "active",
});

beforeEach(() => {
  stubCertificates(LIST_URL);
  fetchTemplatePage.mockResolvedValue(numberedPage([DRAFT, ACTIVE]));
});

describe("TemplatesTable", () => {
  it("shows each version's code, language, subject and state", async () => {
    await renderScreen(<TemplatesTable />);

    await screen.findByText("Good conduct");
    const row = rowOf("Experience");
    expect(row.getByText("character · version 3 · Urdu")).toBeInTheDocument();
    expect(row.getByText("Experience letter")).toBeInTheDocument();
    expect(row.getByText("Staff")).toBeInTheDocument();
    expect(row.getByText("Active")).toBeInTheDocument();
  });

  it("offers Edit on a draft and only View on a version in use", async () => {
    asUser(IT_ADMIN);
    await renderScreen(<TemplatesTable />);

    expect(
      await screen.findByRole("link", { name: "Edit Good conduct, version 1" }),
    ).toHaveAttribute("href", `${LIST_URL}/${TEMPLATE_ID}`);
    expect(screen.getByRole("link", { name: "View Experience, version 3" })).toBeInTheDocument();
  });

  it("offers only View to someone who can't edit templates", async () => {
    asUser(VIEWER);
    await renderScreen(<TemplatesTable />);

    expect(
      await screen.findByRole("link", { name: "View Good conduct, version 1" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Edit/ })).not.toBeInTheDocument();
  });

  it.each([
    ["Status", "Active", "status", "status", "active"],
    ["Category", "Transfer certificate", "category", "category", "transfer_certificate"],
    ["About", "Staff", "subject", "subjectType", "staff"],
  ])("filters by %s and keeps it in the URL", async (label, option, param, queryKey, value) => {
    const user = await renderScreen(<TemplatesTable />);
    await screen.findByText("Good conduct");

    await pick(user, label, option);

    await waitFor(() => {
      expect(lastArg(fetchTemplatePage)).toEqual(expect.objectContaining({ [queryKey]: value }));
    });
    expect(urlParam(param)).toBe(value);
  });

  it("opens with the filters a link carries", async () => {
    stubCertificates(`${LIST_URL}?status=superseded&subject=staff`);
    await renderScreen(<TemplatesTable />);

    expect(await screen.findByText("Nothing matches these filters")).toBeInTheDocument();
    expect(lastArg(fetchTemplatePage)).toEqual(
      expect.objectContaining({ status: "superseded", subjectType: "staff" }),
    );
  });

  it("says there are no templates when the school has none", async () => {
    fetchTemplatePage.mockResolvedValue(numberedPage([]));
    await renderScreen(<TemplatesTable />);

    expect(await screen.findByText("No templates yet")).toBeInTheDocument();
  });

  it("says the list couldn't be loaded", async () => {
    fetchTemplatePage.mockRejectedValue(new Error("offline"));
    await renderScreen(<TemplatesTable />);

    expect(await screen.findByText("The templates couldn't be loaded.")).toBeInTheDocument();
  });
});

describe("TemplatesToolbar", () => {
  it("links to a new template for someone who can create one", async () => {
    await renderScreen(<TemplatesToolbar />);

    expect(screen.getByRole("link", { name: "New template" })).toHaveAttribute(
      "href",
      `${LIST_URL}/new`,
    );
  });

  it("offers no new template without the create key", async () => {
    asUser(VIEWER);
    await renderScreen(<TemplatesToolbar />);

    expect(screen.getByRole("heading", { name: "Certificate templates" })).toBeInTheDocument();
    expect(screen.queryByText("New template")).not.toBeInTheDocument();
  });

  it("keeps the button disabled, saying why, when the permissions can't be read", async () => {
    fetchCurrentUser.mockRejectedValue(new Error("offline"));
    renderWithClient(<TemplatesToolbar />);

    expect(
      await screen.findByTitle(
        "Your permissions couldn't be loaded. Reload the page to try again.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New template" })).toBeDisabled();
  });
});
