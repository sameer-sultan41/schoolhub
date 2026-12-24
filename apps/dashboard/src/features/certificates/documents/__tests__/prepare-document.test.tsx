import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import {
  button,
  refusal,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import { Services } from "@/services";
import {
  certificateDocument,
  DOCUMENT_TEMPLATE,
  STAFF_ID,
  STUDENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import {
  certificateTemplateRow,
  OTHER_TEMPLATE_ID,
} from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { mocked, pick } from "@/test-fixtures/list-screen";

import {
  createDocument,
  fetchActiveTemplates,
  fetchDocument,
  openDocuments,
  stubDocuments,
} from "./documents-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>(
      "../../templates/__tests__/certificates-services-mock",
    )
    .certificatesServicesMock(),
);

const STAFF_TEMPLATE = certificateTemplateRow({
  id: OTHER_TEMPLATE_ID,
  name: "Experience",
  subject_type: "staff",
  locale: "ur",
  status: "active",
  merge_fields: [],
});

async function openPrepare() {
  const user = await openDocuments();
  await user.click(button("Prepare document"));
  await waitFor(() => {
    expect(screen.getByRole("combobox", { name: "Template" })).toBeEnabled();
  });
  return user;
}

/** Chooses the student template and fills in all it needs. */
async function fillIn(user: ReturnType<typeof userEvent.setup>) {
  await pick(user, "Template", "Good character");
  await user.click(button("Choose a student"));
  await user.click(await screen.findByRole("button", { name: /Ayesha Khan/ }));
  await user.type(screen.getByLabelText(/^Conduct/), "Excellent");
  await user.type(screen.getByLabelText(/^Purpose/), "Visa");
}

beforeEach(() => {
  stubDocuments();
  mocked(Services.students.fetchStudentsPage).mockResolvedValue({
    items: [{ id: STUDENT_ID, first_name: "Ayesha", last_name: "Khan", admission_number: "A-1" }],
  } as Awaited<ReturnType<typeof Services.students.fetchStudentsPage>>);
  mocked(Services.staff.fetchStaffPage).mockResolvedValue({
    items: [{ id: STAFF_ID, first_name: "Bilal", last_name: "Ahmed", designation_name: "Teacher" }],
  } as Awaited<ReturnType<typeof Services.staff.fetchStaffPage>>);
});

describe("preparing one document", () => {
  it("saves a draft for the student and opens it to preview and submit", async () => {
    createDocument.mockResolvedValue(certificateDocument());
    const user = await openPrepare();
    await fillIn(user);

    await user.click(button("Save draft"));

    await waitFor(() => {
      expect(createDocument).toHaveBeenCalledWith({
        document_template_id: DOCUMENT_TEMPLATE.id,
        student_id: STUDENT_ID,
        purpose: "Visa",
        manual: { "manual.conduct": "Excellent", "manual.remarks": "" },
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Draft saved.");
    expect(await screen.findByRole("button", { name: "Preview" })).toBeInTheDocument();
    expect(button("Submit for approval")).toBeInTheDocument();
    expect(fetchDocument).toHaveBeenCalled();
  });

  it("asks for a staff member when the template is about staff", async () => {
    fetchActiveTemplates.mockResolvedValue([DOCUMENT_TEMPLATE, STAFF_TEMPLATE]);
    createDocument.mockResolvedValue(certificateDocument());
    const user = await openPrepare();
    await pick(user, "Template", "Experience (Urdu)");
    expect(screen.queryByRole("button", { name: "Choose a student" })).not.toBeInTheDocument();
    await user.click(button("Choose staff member"));
    await user.click(await screen.findByRole("button", { name: /Bilal Ahmed/ }));

    await user.click(button("Save draft"));

    await waitFor(() => {
      expect(createDocument).toHaveBeenCalledWith({
        document_template_id: OTHER_TEMPLATE_ID,
        staff_id: STAFF_ID,
        purpose: "",
        manual: {},
      });
    });
  });

  it("asks for nobody when the template is about neither", async () => {
    fetchActiveTemplates.mockResolvedValue([
      certificateTemplateRow({ name: "Notice", subject_type: "other", status: "active" }),
    ]);
    const user = await openPrepare();

    await pick(user, "Template", "Notice");

    expect(
      screen.getByText("This template isn't about a student or staff member."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Choose/ })).not.toBeInTheDocument();
  });

  it("asks for a template before anything is sent", async () => {
    const user = await openPrepare();

    await user.click(button("Save draft"));

    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(createDocument).not.toHaveBeenCalled();
  });

  it("asks for the person and every blank value at once, before anything is sent", async () => {
    const user = await openPrepare();
    await pick(user, "Template", "Good character");

    await user.click(button("Save draft"));

    expect(await screen.findAllByText("This field is required.")).toHaveLength(3);
    expect(screen.getByLabelText(/^Conduct/)).toHaveAccessibleDescription(/This field is required/);
    expect(screen.getByLabelText(/^Purpose/)).toHaveAccessibleDescription(/This field is required/);
    expect(createDocument).not.toHaveBeenCalled();
  });

  it("shows every blank the server finds in the person's record", async () => {
    createDocument.mockRejectedValue(
      new ApiError({
        code: "domain_rule_violation",
        message: "The request could not be processed.",
        status: 422,
        url: "/generated-documents",
        details: [
          { field: "student.full_name", issue: "Student name has no value." },
          { field: "student.father_name", issue: "Father's name has no value." },
        ],
      }),
    );
    const user = await openPrepare();
    await fillIn(user);

    await user.click(button("Save draft"));

    expect(await screen.findByText(/Student name has no value\./)).toBeInTheDocument();
    expect(screen.getByText(/Father's name has no value\./)).toBeInTheDocument();
  });

  it("explains a person the viewer can't reach", async () => {
    createDocument.mockRejectedValue(
      new ApiError({ code: "not_found", message: "Not found.", status: 404, url: "/" }),
    );
    const user = await openPrepare();
    await fillIn(user);

    await user.click(button("Save draft"));

    expect(await screen.findByText(/You can't prepare a document for this person/)).toBeVisible();
  });

  it("shows a template taken out of use meanwhile on the template field", async () => {
    createDocument.mockRejectedValue(
      refusal("document_template_id", "Only an active template can be used."),
    );
    const user = await openPrepare();
    await fillIn(user);

    await user.click(button("Save draft"));

    expect(await screen.findByText("Only an active template can be used.")).toBeInTheDocument();
  });

  it("says when there is no template to use", async () => {
    fetchActiveTemplates.mockResolvedValue([]);
    await openPrepare();

    expect(screen.getByText(/No active template can be used here/)).toBeInTheDocument();
  });

  it("offers to read the templates again when that failed", async () => {
    fetchActiveTemplates.mockRejectedValueOnce(new Error("offline"));
    const user = await openDocuments();
    await user.click(button("Prepare document"));

    expect(await screen.findByText("The templates couldn't be loaded.")).toBeInTheDocument();
    await user.click(button("Try again"));

    expect(await screen.findByRole("combobox", { name: "Template" })).toBeInTheDocument();
  });
});
