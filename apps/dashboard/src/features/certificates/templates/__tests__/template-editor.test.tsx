import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import {
  certificateTemplate,
  ROLE_ID,
  TEMPLATE_ID,
} from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { pick } from "@/test-fixtures/list-screen";
import { stubObjectUrls } from "@/test-utils";

import {
  asUser,
  button,
  fetchApproverRoles,
  fetchMergeFields,
  fetchTemplate,
  openTemplate,
  refusal,
  savedContent,
  stubCertificates,
  updateTemplate,
  uploadFile,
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

const REASON = {
  key: "manual.reason",
  label: "Reason",
  source: "manual" as const,
  required: true,
  requester_may_fill: false,
};

beforeEach(() => {
  stubCertificates(`/certificates/templates/${TEMPLATE_ID}`);
});

describe("editing a draft", () => {
  it("saves the changes and says so", async () => {
    const saved = certificateTemplate({ body_html: "<p>New</p>" });
    const user = await openTemplate();
    updateTemplate.mockResolvedValue(saved);
    fetchTemplate.mockResolvedValue(saved);
    expect(button("Save draft")).toBeDisabled();

    await user.clear(wording());
    await user.type(wording(), "<p>New</p>");
    await user.click(button("Save draft"));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Draft saved.");
    });
    expect(updateTemplate).toHaveBeenCalledWith(
      TEMPLATE_ID,
      expect.objectContaining({ body_html: "<p>New</p>", approval_chain: null }),
    );
    expect(await screen.findByRole("button", { name: "Save draft" })).toBeDisabled();
  });

  it("shows an unknown merge field's refusal on the wording, naming the fields", async () => {
    const issue = "These merge fields are not declared: student.nickname, exam.rank.";
    const user = await openTemplate();
    updateTemplate.mockRejectedValue(
      refusal("body_html", issue, { undeclared_variables: ["student.nickname", "exam.rank"] }),
    );

    fireEvent.change(wording(), { target: { value: "{{student.nickname}} {{exam.rank}}" } });
    await user.click(button("Save draft"));

    await waitFor(() => {
      expect(wording()).toHaveAccessibleDescription(expect.stringContaining(issue));
    });
    expect(wording()).toBeInvalid();
    expect(wording()).toHaveValue("{{student.nickname}} {{exam.rank}}");
  });

  it("shows the server's refusal of too much CSS on the wording", async () => {
    const issue = "The style rules are too long: at most 20000 characters.";
    const user = await openTemplate();
    updateTemplate.mockRejectedValue(refusal("body_html", issue));

    await user.type(wording(), " ");
    await user.click(button("Save draft"));

    await waitFor(() => {
      expect(wording()).toHaveAccessibleDescription(expect.stringContaining(issue));
    });
  });

  it("shows a refusal on a row in the section that holds it", async () => {
    const user = await openTemplate();
    updateTemplate.mockRejectedValue(refusal("merge_fields[0].label", "This label is too long."));

    await user.type(wording(), " ");
    await user.click(button("Save draft"));

    const section = screen.getByRole("group", { name: "Merge fields" });
    expect(await within(section).findByRole("alert")).toHaveTextContent("This label is too long.");
  });

  it("shows a refusal the form has no input for at the top", async () => {
    const issue = "This category always needs approval.";
    const user = await openTemplate();
    updateTemplate.mockRejectedValue(refusal("requires_approval", issue));

    await user.type(wording(), " ");
    await user.click(button("Save draft"));

    expect(await screen.findByText(issue)).toBeInTheDocument();
  });

  it("shows a version read-only to someone without the update key", async () => {
    asUser(VIEWER);
    await openTemplate();

    expect(wording()).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save draft" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Insert a merge field" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Activate" })).not.toBeInTheDocument();
    expect(fetchApproverRoles).not.toHaveBeenCalled();
  });
});

describe("the merge-field picker", () => {
  async function insert(user: Awaited<ReturnType<typeof openTemplate>>, field: string) {
    await waitFor(() => {
      expect(button("Insert a merge field")).toBeEnabled();
    });
    await user.click(button("Insert a merge field"));
    await user.click(await screen.findByRole("menuitem", { name: field }));
  }

  it("inserts at the cursor, declares the field and puts the cursor after it", async () => {
    const user = await openTemplate({ body_html: "<p>From to</p>" });
    act(() => {
      wording().focus();
      wording().setSelectionRange(8, 8);
    });

    await insert(user, "School name");

    expect(wording()).toHaveValue("<p>From {{school.name}}to</p>");
    await waitFor(() => {
      expect(wording()).toHaveFocus();
    });
    expect(wording().selectionStart).toBe(8 + "{{school.name}}".length);
    expect(button("Remove School name")).toBeInTheDocument();
  });

  it("adds the field at the end when the wording never had focus", async () => {
    const user = await openTemplate({ body_html: "<p>Hello</p>" });

    await insert(user, "Student name");

    expect(wording()).toHaveValue("<p>Hello</p>{{student.name}}");
  });

  it("offers the subject's record fields and the template's own manual fields", async () => {
    const user = await openTemplate({ merge_fields: [REASON] });

    await user.click(button("Insert a merge field"));

    await waitFor(() => {
      expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
        "Student name",
        "School name",
        "Reason",
      ]);
    });
  });

  it("says when the record fields couldn't be loaded", async () => {
    fetchMergeFields.mockRejectedValue(new Error("offline"));
    await openTemplate();

    expect(
      await screen.findByText("The record fields couldn't be loaded, so they can't be inserted."),
    ).toBeInTheDocument();
  });
});

describe("manual fields", () => {
  it("adds one with Enter, without saving, and lets a family fill it in", async () => {
    const user = await openTemplate({ merge_fields: [] });
    updateTemplate.mockResolvedValue(certificateTemplate());

    await user.type(
      screen.getByRole("textbox", { name: "New field to fill in by hand" }),
      "Reason for leaving{Enter}",
    );
    expect(updateTemplate).not.toHaveBeenCalled();
    expect(screen.getByText("{{manual.reason_for_leaving}}")).toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "The family can fill this in" }));
    await user.click(screen.getByRole("switch", { name: "Required" }));
    await user.click(button("Save draft"));

    await waitFor(() => {
      expect(updateTemplate).toHaveBeenCalled();
    });
    expect(savedContent()).toMatchObject({
      merge_fields: expect.arrayContaining([
        {
          key: "manual.reason_for_leaving",
          label: "Reason for leaving",
          required: false,
          requester_may_fill: true,
        },
      ]) as unknown,
    });
  });

  it("doesn't offer a family's answer on a staff template", async () => {
    await openTemplate({ category: "custom", subject_type: "staff", merge_fields: [REASON] });

    expect(screen.getByRole("switch", { name: "Required" })).toBeInTheDocument();
    expect(
      screen.queryByRole("switch", { name: "The family can fill this in" }),
    ).not.toBeInTheDocument();
  });

  it("removes a field", async () => {
    const user = await openTemplate({ merge_fields: [REASON] });

    await user.click(button("Remove Reason"));

    expect(screen.getByText("No merge fields yet.")).toBeInTheDocument();
  });
});

describe("signatories", () => {
  it("asks for a name and takes a signature only from the same person every time", async () => {
    const restoreObjectUrls = stubObjectUrls("blob:signature");
    try {
      const user = await openTemplate();
      uploadFile.mockResolvedValue("file-1");
      updateTemplate.mockResolvedValue(certificateTemplate());

      await user.click(button("Add signatory"));
      const row = within(screen.getByRole("group", { name: "Signatory 1" }));
      expect(row.queryByLabelText("Signature image")).not.toBeInTheDocument();
      await user.type(row.getByRole("textbox", { name: "Title, such as Principal" }), "Principal");
      await pick(user, "Who signs", "The same person every time");
      await user.click(button("Save draft"));
      expect(await screen.findByText("Enter the name to print.")).toBeInTheDocument();

      await user.type(row.getByRole("textbox", { name: "Name" }), "Ayesha Khan");
      await user.upload(
        row.getByLabelText("Signature image"),
        new File(["x"], "signature.png", { type: "image/png" }),
      );
      await row.findByRole("button", { name: "Remove signature" });
      await user.click(button("Save draft"));

      await waitFor(() => {
        expect(savedContent()).toMatchObject({
          signatory_config: [
            {
              title: "Principal",
              name_source: "fixed",
              name: "Ayesha Khan",
              signature_file_id: "file-1",
            },
          ],
        });
      });
    } finally {
      restoreObjectUrls();
    }
  });

  it("removes a signatory, and a signature on its own", async () => {
    const user = await openTemplate({
      signatory_config: [
        {
          title: "Principal",
          name_source: "fixed",
          name: "Ayesha Khan",
          signature_file_id: "file-1",
        },
      ],
    });

    await user.click(button("Remove signature"));
    expect(screen.queryByRole("button", { name: "Remove signature" })).not.toBeInTheDocument();
    await user.click(button("Remove signatory 1"));

    expect(screen.getByText("No signatories yet.")).toBeInTheDocument();
  });
});

describe("the approval rules", () => {
  const DEFAULT_CHAIN = "Use the school's approval chain";

  it("offers no Reports-to on a student template", async () => {
    const user = await openTemplate();

    await user.click(screen.getByRole("switch", { name: DEFAULT_CHAIN }));
    await user.click(button("Add step"));
    await user.click(screen.getByRole("combobox", { name: "Step 1 approver" }));

    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "A role",
      "Any approver",
    ]);
  });

  it("warns a staff template's Reports-to that a manager without the key is skipped", async () => {
    await openTemplate({
      category: "custom",
      subject_type: "staff",
      approval_chain: [{ kind: "reports_to" }],
    });

    expect(
      screen.getByText(
        "A manager who can't approve certificates is skipped. If nobody in the chain can approve, the certificate can't be submitted.",
      ),
    ).toBeInTheDocument();
  });

  it("saves the template's own chain with a role from the certificates list", async () => {
    const user = await openTemplate();
    updateTemplate.mockResolvedValue(certificateTemplate());

    await user.click(screen.getByRole("switch", { name: DEFAULT_CHAIN }));
    await user.click(button("Add step"));
    await user.click(button("Save draft"));
    expect(
      await screen.findByText("Give the chain 1 to 5 steps, with a role on every role step."),
    ).toBeInTheDocument();
    expect(updateTemplate).not.toHaveBeenCalled();

    await pick(user, "Step 1 role", "Principal");
    await user.click(button("Save draft"));

    await waitFor(() => {
      expect(updateTemplate).toHaveBeenCalled();
    });
    expect(savedContent()).toMatchObject({
      approval_chain: [{ kind: "role", role_id: ROLE_ID }],
    });
  });

  it("lets only a bonafide certificate go without approval", async () => {
    const user = await openTemplate({ category: "bonafide" });

    await user.click(screen.getByRole("switch", { name: "Needs approval" }));

    expect(screen.queryByRole("switch", { name: DEFAULT_CHAIN })).not.toBeInTheDocument();
  });

  it("has no approval switch on any other category", async () => {
    await openTemplate();

    expect(screen.getByRole("switch", { name: DEFAULT_CHAIN })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Needs approval" })).not.toBeInTheDocument();
  });

  it("fixes one per session on for a transfer certificate", async () => {
    await openTemplate({ category: "transfer_certificate", one_per_session: true });

    const onePerSession = screen.getByRole("switch", { name: "One per student each session" });
    expect(onePerSession).toBeChecked();
    expect(onePerSession).toBeDisabled();
  });

  it("offers one per session and portal requests for students only", async () => {
    await openTemplate({ category: "staff_noc", subject_type: "staff" });

    expect(screen.queryByRole("switch", { name: /One per student/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: /Families can request/ })).not.toBeInTheDocument();
  });
});
