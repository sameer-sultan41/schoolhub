import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import {
  certificateTemplate,
  TEMPLATE_ID,
} from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { lastArg, pick } from "@/test-fixtures/list-screen";
import { renderWithClient } from "@/test-utils";

import { NewTemplate } from "../editor/new-template";
import {
  asUser,
  button,
  createTemplate,
  fetchCurrentUser,
  fetchStarters,
  refusal,
  renderScreen,
  stubCertificates,
  VIEWER,
  wording,
} from "./certificates-test-support";

const mockPush = jest.fn();

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return { ...testUtils.createNavigationMock(), useRouter: () => ({ push: mockPush }) };
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>("./certificates-services-mock")
    .certificatesServicesMock(),
);

const NOT_IN_THIS_CHAIN = /“Their manager” can't approve in this chain/;

beforeEach(() => {
  stubCertificates("/certificates/templates/new");
});

type User = Awaited<ReturnType<typeof renderScreen>>;

async function fillIn(user: User, { code = "conduct" } = {}) {
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Conduct letter");
  await user.type(screen.getByRole("textbox", { name: "Code" }), code);
  fireEvent.change(wording(), { target: { value: "<p>Of good conduct.</p>" } });
}

describe("NewTemplate", () => {
  it("creates a draft and opens it", async () => {
    createTemplate.mockResolvedValue(certificateTemplate());
    const user = await renderScreen(<NewTemplate />);

    await fillIn(user);
    await pick(user, "Language", "Urdu");
    await user.click(button("Create draft"));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/certificates/templates/${TEMPLATE_ID}`);
    });
    expect(toast.success).toHaveBeenCalledWith("Draft created.");
    expect(lastArg(createTemplate)).toMatchObject({
      name: "Conduct letter",
      code: "conduct",
      locale: "ur",
      category: "custom",
      subject_type: "student",
      body_html: "<p>Of good conduct.</p>",
      approval_chain: null,
    });
  });

  it("fills the form from a built-in template, ready to save", async () => {
    createTemplate.mockResolvedValue(certificateTemplate());
    const user = await renderScreen(<NewTemplate />);

    await user.click(await screen.findByRole("button", { name: "Transfer certificate" }));
    // Nothing was written yet, so there is nothing to ask about.
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Code" })).toHaveValue("leaving");
    expect(wording()).toHaveValue("<p>{{student.name}} has left {{school.name}}.</p>");
    await user.click(button("Create draft"));

    await waitFor(() => {
      expect(createTemplate).toHaveBeenCalled();
    });
    expect(lastArg(createTemplate)).toMatchObject({
      category: "transfer_certificate",
      one_per_session: true,
    });
  });

  it("asks before a built-in template replaces what was written", async () => {
    const user = await renderScreen(<NewTemplate />);
    const starter = await screen.findByRole("button", { name: "Transfer certificate" });
    await fillIn(user);

    await user.click(starter);
    const asked = within(
      await screen.findByRole("alertdialog", { name: "Replace what you have written?" }),
    );
    await user.click(asked.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(wording()).toHaveValue("<p>Of good conduct.</p>");

    await user.click(starter);
    const askedAgain = within(await screen.findByRole("alertdialog"));
    await user.click(askedAgain.getByRole("button", { name: "Replace" }));
    await waitFor(() => {
      expect(wording()).toHaveValue("<p>{{student.name}} has left {{school.name}}.</p>");
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("still lets a template be written when the built-in ones can't be loaded", async () => {
    fetchStarters.mockRejectedValue(new Error("offline"));
    await renderScreen(<NewTemplate />);

    expect(
      await screen.findByText(
        "The built-in templates couldn't be loaded. You can still write your own.",
      ),
    ).toBeInTheDocument();
    expect(wording()).toBeEnabled();
  });

  it("shows a code already in use on the code", async () => {
    const issue =
      "A template with this code and language already exists. Start a new version of it.";
    createTemplate.mockRejectedValue(refusal("code", issue));
    const user = await renderScreen(<NewTemplate />);

    await fillIn(user);
    await user.click(button("Create draft"));

    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Code" })).toHaveAccessibleDescription(
        expect.stringContaining(issue),
      );
    });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("refuses a badly formed code before sending it", async () => {
    const user = await renderScreen(<NewTemplate />);

    await fillIn(user, { code: "Conduct Letter" });
    await user.click(button("Create draft"));

    expect(
      await screen.findByText(
        "Use lowercase letters and numbers, joined by single hyphens or underscores.",
      ),
    ).toBeInTheDocument();
    expect(createTemplate).not.toHaveBeenCalled();
  });

  it("sets who the template is about from its category", async () => {
    const user = await renderScreen(<NewTemplate />);
    const about = screen.getByRole("combobox", { name: "About" });
    expect(about).toBeEnabled();

    await pick(user, "Category", "Experience letter");

    expect(about).toHaveTextContent("Staff");
    expect(about).toBeDisabled();
  });

  it("turns one per session on for a transfer certificate, and off on leaving it", async () => {
    const user = await renderScreen(<NewTemplate />);
    const onePerSession = () =>
      screen.getByRole("switch", { name: "One per student each session" });

    await pick(user, "Category", "Transfer certificate");
    expect(onePerSession()).toBeChecked();

    await pick(user, "Category", "Character certificate");
    expect(onePerSession()).not.toBeChecked();
  });

  it("keeps a Reports-to step and says why it's refused once the subject is a student", async () => {
    const user = await renderScreen(<NewTemplate />);
    await fillIn(user);
    await pick(user, "About", "Staff");
    await user.click(screen.getByRole("switch", { name: "Use the school's approval chain" }));
    await user.click(button("Add step"));
    await pick(user, "Step 1 approver", "Their manager");
    expect(screen.queryByText(NOT_IN_THIS_CHAIN)).not.toBeInTheDocument();

    await pick(user, "About", "Student");

    expect(screen.getByText(NOT_IN_THIS_CHAIN)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Step 1 approver" })).toHaveTextContent(
      "Their manager",
    );
    await user.click(button("Create draft"));
    await waitFor(() => {
      // On the step and, once refused, on the chain as a whole.
      expect(screen.getAllByText(NOT_IN_THIS_CHAIN)).toHaveLength(2);
    });
    expect(createTemplate).not.toHaveBeenCalled();
  });

  it("is refused to someone without the create key", async () => {
    asUser(VIEWER);
    await renderScreen(<NewTemplate />);

    expect(screen.getByText("You can't create templates")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create draft" })).not.toBeInTheDocument();
  });

  it("says the permissions couldn't be loaded", async () => {
    fetchCurrentUser.mockRejectedValue(new Error("offline"));
    renderWithClient(<NewTemplate />);

    expect(
      await screen.findByText("Your permissions couldn't be loaded. Reload the page to try again."),
    ).toBeInTheDocument();
  });
});
