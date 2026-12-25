import { screen, waitFor } from "@testing-library/react";

import {
  ROLE_ID,
  TEMPLATE_ID,
} from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { lastArg, pick } from "@/test-fixtures/list-screen";

import { NewTemplate } from "../editor/new-template";
import {
  asUser,
  button,
  createTemplate,
  fetchApproverRoles,
  insertField,
  openTemplate,
  refusal,
  renderScreen,
  stubCertificates,
  VIEWER,
  wording,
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

const OWN_CHAIN = { approval_chain: [{ kind: "role" as const, role_id: ROLE_ID }] };

describe("switching a new template's subject", () => {
  beforeEach(() => {
    stubCertificates("/certificates/templates/new");
  });

  async function startStudentTemplate() {
    const user = await renderScreen(<NewTemplate />);
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Conduct letter");
    await user.type(screen.getByRole("textbox", { name: "Code" }), "conduct");
    await insertField(user, "Student name");
    await insertField(user, "School name");
    await user.type(
      screen.getByRole("textbox", { name: "New field to fill in by hand" }),
      "Reason{Enter}",
    );
    return user;
  }

  function expectOnlyTheOldSubjectsFieldGone() {
    expect(screen.queryByRole("button", { name: "Remove Student name" })).not.toBeInTheDocument();
    expect(button("Remove School name")).toBeInTheDocument();
    expect(button("Remove Reason")).toBeInTheDocument();
    expect(wording()).toHaveValue("{{student.name}}{{school.name}}");
  }

  it("drops the old subject's fields, and names one the wording still uses when it is refused", async () => {
    const issue = "These merge fields are not declared: student.name.";
    createTemplate.mockRejectedValue(
      refusal("body_html", issue, { undeclared_variables: ["student.name"] }),
    );
    const user = await startStudentTemplate();

    await pick(user, "About", "Staff");
    expectOnlyTheOldSubjectsFieldGone();

    await user.click(button("Create draft"));
    await waitFor(() => {
      expect(wording()).toHaveAccessibleDescription(expect.stringContaining(issue));
    });
    expect(lastArg(createTemplate)).toMatchObject({
      subject_type: "staff",
      merge_fields: [{ key: "school.name" }, { key: "manual.reason" }],
    });
  });

  it("drops them when a category changes the subject", async () => {
    const user = await startStudentTemplate();

    await pick(user, "Category", "Experience letter");

    expectOnlyTheOldSubjectsFieldGone();
  });
});

describe("a template's own chain, to someone who can only view it", () => {
  beforeEach(() => {
    stubCertificates(`/certificates/templates/${TEMPLATE_ID}`);
  });

  it("says the role's name is hidden, not that loading it failed", async () => {
    asUser(VIEWER);
    await openTemplate(OWN_CHAIN);

    const role = screen.getByRole("combobox", { name: "Step 1 role" });
    expect(role).toHaveTextContent("You can't see this role's name");
    expect(role).toBeDisabled();
    expect(screen.queryByText(/The roles couldn't be loaded/)).not.toBeInTheDocument();
    expect(fetchApproverRoles).not.toHaveBeenCalled();
  });

  it("still says so when an editor's roles fail to load", async () => {
    fetchApproverRoles.mockRejectedValue(new Error("offline"));
    await openTemplate(OWN_CHAIN);

    expect(await screen.findByText(/The roles couldn't be loaded/)).toBeInTheDocument();
  });
});
