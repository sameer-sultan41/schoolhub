import { screen, waitFor } from "@testing-library/react";

import {
  button,
  refusal,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import {
  DOCUMENT_TEMPLATE,
  JOB_ID,
  STAFF_ID,
  STUDENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import { certificateTemplateRow } from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { pick } from "@/test-fixtures/list-screen";

import {
  CLASS_ID,
  DEPARTMENT_ID,
  failure,
  fetchClasses,
  openBulk,
  pickClass,
  runForClass,
  SECTION_ID,
  stubBulkPrepare,
  typeValues,
} from "./bulk-prepare-test-support";
import {
  bulkGenerateDocuments,
  fetchActiveTemplates,
  openDocuments,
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

/** The body of the last request to prepare drafts. */
const sentBody = () => bulkGenerateDocuments.mock.calls.at(-1)?.[0];

beforeEach(() => {
  stubBulkPrepare();
});

describe("choosing whom to prepare for", () => {
  it("prepares for a section, with the typed values", async () => {
    const user = await openBulk();
    await pickClass(user);
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Section" })).toBeEnabled();
    });
    await pick(user, "Section", "Blue");
    await typeValues(user);
    await user.click(button("Prepare drafts"));

    expect(await screen.findByText("2 drafts prepared.")).toBeInTheDocument();
    expect(sentBody()).toEqual({
      document_template_id: DOCUMENT_TEMPLATE.id,
      section_id: SECTION_ID,
      purpose: "Visa",
      manual: { "manual.conduct": "Good", "manual.remarks": "" },
    });
  });

  it("asks for every blank required value before anything is sent", async () => {
    const user = await openBulk();
    await pick(user, "Prepare for", "A whole class");
    await pickClass(user);

    await user.click(button("Prepare drafts"));

    expect(await screen.findAllByText("This field is required.")).toHaveLength(2);
    expect(screen.getByLabelText(/^Conduct/)).toHaveAccessibleDescription(/This field is required/);
    expect(screen.getByLabelText(/^Purpose/)).toHaveAccessibleDescription(/This field is required/);
    expect(bulkGenerateDocuments).not.toHaveBeenCalled();
  });

  it("prepares for a whole class", async () => {
    await runForClass();

    expect(sentBody()).toEqual(expect.objectContaining({ class_id: CLASS_ID }));
    expect(sentBody()).not.toHaveProperty("section_id");
  });

  it("prepares for the students picked, leaving out one taken back", async () => {
    const user = await openBulk();
    await pick(user, "Prepare for", "Chosen students");
    await typeValues(user);
    const choose = async () => {
      await user.click(button("Choose a student"));
      await user.click(await screen.findByRole("button", { name: /A-1/ }));
    };
    await choose();
    await user.click(await screen.findByRole("button", { name: "Remove Ayesha Khan" }));
    await user.click(button("Prepare drafts"));
    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(bulkGenerateDocuments).not.toHaveBeenCalled();

    await choose();
    await user.click(button("Prepare drafts"));

    await waitFor(() => {
      expect(sentBody()).toEqual(expect.objectContaining({ student_ids: [STUDENT_ID] }));
    });
  });

  it("prepares for a department when the template is about staff", async () => {
    const user = await openBulk("Experience");
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Department" })).toBeEnabled();
    });
    await pick(user, "Department", "Science");
    await user.click(button("Prepare drafts"));

    await waitFor(() => {
      expect(sentBody()).toEqual(expect.objectContaining({ department_id: DEPARTMENT_ID }));
    });
  });

  it("prepares for the staff picked", async () => {
    const user = await openBulk("Experience");
    await pick(user, "Prepare for", "Chosen staff");
    await user.click(button("Choose staff member"));
    await user.click(await screen.findByRole("button", { name: /Teacher/ }));
    await user.click(button("Prepare drafts"));

    await waitFor(() => {
      expect(sentBody()).toEqual(expect.objectContaining({ staff_ids: [STAFF_ID] }));
    });
  });

  it("doesn't offer a template about nobody", async () => {
    fetchActiveTemplates.mockResolvedValue([
      certificateTemplateRow({ subject_type: "other", status: "active" }),
    ]);
    const user = await openDocuments();
    await user.click(button("Prepare for a group"));

    expect(await screen.findByText(/No active template can be used here/)).toBeInTheDocument();
  });

  it("says when the classes can't be read", async () => {
    fetchClasses.mockRejectedValue(new Error("offline"));
    await openBulk();

    expect(await screen.findByText(/This list couldn't be loaded/)).toBeInTheDocument();
  });

  it("shows a refusal on the group it names", async () => {
    bulkGenerateDocuments.mockRejectedValue(refusal("class_id", "This class is closed."));
    const user = await openBulk();
    await pick(user, "Prepare for", "A whole class");
    await pickClass(user);
    await typeValues(user);

    await user.click(button("Prepare drafts"));

    expect(await screen.findByText("This class is closed.")).toBeInTheDocument();
  });

  it("explains a group with nobody the viewer can reach", async () => {
    bulkGenerateDocuments.mockRejectedValue(failure(404));
    const user = await openBulk();
    await pick(user, "Prepare for", "A whole class");
    await pickClass(user);
    await typeValues(user);

    await user.click(button("Prepare drafts"));

    expect(
      await screen.findByText("There is nobody here you can prepare a document for."),
    ).toBeInTheDocument();
  });

  it("sends the same idempotency key when an unanswered request is tried again", async () => {
    bulkGenerateDocuments
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ jobId: JOB_ID });
    const user = await openBulk();
    await pick(user, "Prepare for", "A whole class");
    await pickClass(user);
    await typeValues(user);
    await user.click(button("Prepare drafts"));
    await screen.findByText("Something went wrong. Please try again.");

    await user.click(button("Prepare drafts"));

    await waitFor(() => {
      expect(bulkGenerateDocuments).toHaveBeenCalledTimes(2);
    });
    const [first, second] = bulkGenerateDocuments.mock.calls.map((call) => call[1]);
    expect(second).toBe(first);
  });
});
